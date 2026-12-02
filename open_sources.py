"""Read-only open sources. Never starts third-party collectors or their browsers."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
import json
import math
import re
import sqlite3
import tempfile
import threading

ROOT = Path(__file__).resolve().parent
API = 'https://prices.openfoodfacts.org/api/v1/'
REPOS = {'oi-pyaterochka': 'Open-Inflation/pyaterochka_api',
         'oi-perekrestok': 'Open-Inflation/perekrestok_api',
         'retail-tracker': 'Egorka4792/retail-price-tracker'}


class SourceError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def now():
    return datetime.now(timezone.utc).isoformat()


def get_json(url):
    # Callers construct fixed, public endpoints; never accept an arbitrary URL.
    try:
        with build_opener(NoRedirect).open(Request(url, headers={'Accept': 'application/json', 'User-Agent': 'KorzinaOpenSources/1.3'}), timeout=18) as response:
            raw = response.read(8 * 1024 * 1024 + 1)
            if len(raw) > 8 * 1024 * 1024:
                raise SourceError('Ответ открытого источника слишком большой.')
            data = json.loads(raw)
            if not isinstance(data, dict):
                raise SourceError('Источник вернул неподдерживаемый формат.')
            return data
    except HTTPError as error:
        raise SourceError(f'Источник вернул HTTP {error.code}.') from None
    except (URLError, OSError, ValueError):
        raise SourceError('Источник не ответил или вернул другой формат.') from None


def chain(value):
    name = str(value or '').casefold().replace('ё', 'е').strip()
    if 'пятерочк' in name:
        return 'pyaterochka'
    if 'перекресток' in name:
        return 'perekrestok'
    if 'самокат' in name:
        return 'samokat'
    if 'магнит' in name and not any(x in name for x in ('косметик', 'аптека', 'маркет')):
        return 'magnit'
    return None


def open_prices():
    """Fetch only the four chains in Moscow, preserving observations (not just minima)."""
    locations, location_limited = [], False
    for page in range(1, 6):
        data = get_json(API + 'locations?' + urlencode({'osm_address_country_code': 'ru', 'size': 100, 'page': page}))
        locations.extend(data.get('items', []))
        if page >= data.get('pages', 1):
            break
    else:
        location_limited = True
    selected = [s for s in locations if (s.get('osm_address_city') or '').casefold() == 'москва'
                and chain(s.get('osm_brand') or s.get('osm_name'))]
    products, limited = [], location_limited or len(selected) > 20
    for location in selected[:20]:
        store = chain(location.get('osm_brand') or location.get('osm_name'))
        for page in range(1, 6):
            data = get_json(API + 'prices?' + urlencode({'location_id': int(location['id']), 'currency': 'RUB', 'size': 100, 'page': page, 'order_by': '-date'}))
            for price in data.get('items', []):
                if price.get('currency') != 'RUB':
                    continue
                try:
                    amount = float(price['price'])
                    if not math.isfinite(amount) or amount <= 0:
                        continue
                except (KeyError, ValueError, TypeError):
                    continue
                product = price.get('product') or {}
                title = price.get('product_name') or product.get('product_name') or ('Товар ' + str(price.get('product_code') or price['id']))
                products.append({'id': 'openprices:' + str(price['id']), 'store': store, 'name': str(title)[:500],
                    'price': amount, 'price_basis': 'unknown', 'available': False,
                    'ean': str(price.get('product_code') or ''), 'observed_at': price.get('date'),
                    'location_name': location.get('osm_name'), 'location_id': location['id'],
                    'url': 'https://prices.openfoodfacts.org/prices/' + str(price['id'])})
            if page >= data.get('pages', 1):
                break
        else:
            limited = True
    return {'data': {'format': 'korzina.catalog.v1', 'provider': 'Open Prices', 'city': 'Москва', 'currency': 'RUB',
                    'channel': 'retail_observation', 'delivery_address': '', 'complete': False,
                    'attribution': 'Цены: Open Prices / Open Food Facts · ODbL',
                    'attribution_url': 'https://prices.openfoodfacts.org/', 'products': products},
            'example': False, 'fetchedAt': now(), 'stats': {'locations': len(selected), 'observations': len(products),
                    'limited': limited, 'latestObservation': max((p['observed_at'] for p in products if p['observed_at']), default=None)}}


def read_tracker(content):
    """Import the real collector schema without executing its code or SQL from the file."""
    if len(content) > 32 * 1024 * 1024 or not content.startswith(b'SQLite format 3\x00'):
        raise SourceError('Нужна база SQLite prices*.db размером до 32 МБ.')
    products = []
    with tempfile.TemporaryDirectory(prefix='korzina-tracker-') as directory:
        path = Path(directory) / 'prices.db'
        path.write_bytes(content)
        try:
            with sqlite3.connect(path.as_uri() + '?mode=ro&immutable=1', uri=True, timeout=1) as db:
                db.execute('PRAGMA trusted_schema=OFF')
                db.execute('PRAGMA query_only=ON')
                ticks = [0]
                def stop():
                    ticks[0] += 1
                    return ticks[0] > 10000
                db.set_progress_handler(stop, 1000)
                tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                if 'prices' not in tables:
                    raise SourceError('В базе нет таблицы prices из Retail Price Tracker.')
                required = {'date', 'store', 'name', 'price_discount', 'price_regular'}
                columns = {r[1] for r in db.execute('PRAGMA table_info(prices)')}
                if not required <= columns:
                    raise SourceError('Структура базы отличается от Retail Price Tracker.')
                # The prices table can contain chain-level minima. Keep that distinction.
                rows = db.execute('SELECT date, store, name, price_discount, price_regular FROM prices ORDER BY date DESC LIMIT 20001').fetchall()
                limited = len(rows) > 20000
                for i, (date, store_name, name, discount, regular) in enumerate(rows[:20000]):
                    store = chain(store_name)
                    amount = discount if discount is not None else regular
                    if store and isinstance(name, str) and isinstance(amount, (int, float)) and math.isfinite(amount) and amount > 0:
                        products.append({'id': 'tracker:aggregate:' + str(i), 'store': store, 'name': name[:500],
                            'price': amount, 'price_basis': 'unknown', 'available': False,
                            'observed_at': date, 'location_name': str(store_name)[:250], 'aggregate': True})
                if 'store_breakdown' in tables:
                    columns = {r[1] for r in db.execute('PRAGMA table_info(store_breakdown)')}
                    if {'date', 'parent', 'sub', 'name', 'price_discount', 'price_regular'} <= columns:
                        rows = db.execute('SELECT date, parent, sub, name, price_discount, price_regular FROM store_breakdown ORDER BY date DESC LIMIT 20001').fetchall()
                        limited = limited or len(rows) > 20000
                        for i, (date, parent, sub, name, discount, regular) in enumerate(rows[:20000]):
                            store, amount = chain(parent), discount if discount is not None else regular
                            if store and isinstance(name, str) and isinstance(amount, (int, float)) and math.isfinite(amount) and amount > 0:
                                products.append({'id': 'tracker:store:' + str(i), 'store': store, 'name': name[:500],
                                    'price': amount, 'price_basis': 'unknown', 'available': False,
                                    'observed_at': date, 'location_name': str(sub)[:250], 'aggregate': False})
        except sqlite3.Error:
            raise SourceError('Не удалось прочитать базу SQLite. Файл повреждён или имеет неподдерживаемую структуру.') from None
    if not products:
        raise SourceError('В базе нет цен выбранных четырёх сетей.')
    return {'data': {'format': 'korzina.catalog.v1', 'provider': 'Retail Price Tracker', 'currency': 'RUB', 'city': 'Москва',
                    'channel': 'unknown', 'complete': False, 'products': products,
                    'attribution': 'Данные локального Retail Price Tracker; канал продаж не подтверждён',
                    'attribution_url': 'https://github.com/Egorka4792/retail-price-tracker'},
            'example': False, 'fetchedAt': now(), 'stats': {'observations': len(products), 'limited': limited}}


class OpenSources:
    def __init__(self):
        self.lock = threading.Lock()
        self.results = {}
        self.catalog = None

    def check_one(self, source):
        result = {'id': source['id'], 'checkedAt': now(), 'catalogLoaded': False}
        try:
            if source['id'] in REPOS:
                metadata = get_json('https://api.github.com/repos/' + REPOS[source['id']])
                result.update(state='code_only', archived=bool(metadata.get('archived')),
                              message='Исходный код доступен. Каталог магазина не получен.',
                              lastCodeUpdate=metadata.get('pushed_at'))
            elif source['id'] == 'openprices':
                data = get_json(API + 'prices?location__osm_address_country_code=ru&size=1&order_by=-date')
                result.update(state='public_reference', count=data.get('total', 0),
                              latestObservation=(data.get('items') or [{}])[0].get('date'),
                              message='API доступен без ключа. Это наблюдения цен по России, не каталог доставки.')
            elif source['id'] == 'shopoclick':
                data = get_json('https://shopoclick.ru/content/dannye/primer.json')
                result.update(state='example_only', count=len(data.get('products', [])),
                              message='Доступен публичный пример. Полная выгрузка не подключена.')
            else:
                get_json('https://ai.samokat.ru/.well-known/oauth-protected-resource/mcp')
                result.update(state='authorization_required', message='Сервер авторизации доступен. Нужны допуск клиента и вход; товары не загружены.')
        except SourceError as error:
            result.update(state='error', message=str(error))
        return result

    def list(self):
        sources = json.loads((ROOT / 'open-sources.json').read_text())
        with self.lock:
            return [{**s, **self.results.get(s['id'], {'state': 'not_checked', 'message': 'Ещё не проверено.'})} for s in sources]

    def check_all(self):
        sources = json.loads((ROOT / 'open-sources.json').read_text())
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(self.check_one, sources))
        with self.lock:
            self.results = {r['id']: r for r in results}
        return self.list()

    def load_prices(self):
        try:
            catalog = open_prices()
        except SourceError:
            with self.lock:
                self.catalog = None
            raise
        with self.lock:
            self.catalog = catalog
        return catalog
