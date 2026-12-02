"""Read public retailer APIs without browser automation or account credentials."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, HTTPRedirectHandler, build_opener
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
import gzip
import io
import json
import math
import re
import threading
import time

TEST_ADDRESS = 'Москва, Варшавское шоссе, 26'
LAT, LON = 55.684377279281065, 37.621636109865605
NAMES = {'magnit': 'Магнит', 'pyaterochka': 'Пятёрочка', 'perekrestok': 'Перекрёсток', 'samokat': 'Самокат'}
ROOT = Path(__file__).resolve().parent
MAX_RESPONSE = 8 * 1024 * 1024


class CatalogError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def now():
    return datetime.now(timezone.utc).isoformat()


def request_json(url, payload=None):
    # URLs are fixed in the collectors below. No cookies, passwords or proxy settings.
    headers = {'Accept': 'application/json', 'Content-Type': 'application/json',
               'User-Agent': 'MagnitOmni/8.92.0' if 'magnit.ru' in url else 'KorzinaSourceCheck/1.4',
               'X-Device-Platform': 'iOS'}
    body = json.dumps(payload).encode() if payload is not None else None
    try:
        with build_opener(NoRedirect).open(Request(url, data=body, headers=headers), timeout=18) as response:
            raw = response.read(MAX_RESPONSE + 1)
            if len(raw) > MAX_RESPONSE:
                raise CatalogError('Ответ API превышает допустимый размер.')
            if raw[:2] == b'\x1f\x8b':
                with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
                    raw = stream.read(MAX_RESPONSE + 1)
                if len(raw) > MAX_RESPONSE:
                    raise CatalogError('Распакованный ответ API слишком большой.')
            return json.loads(raw)
    except HTTPError as error:
        raise CatalogError(f'API вернул HTTP {error.code}. Каталог не получен.') from None
    except (URLError, OSError, ValueError, EOFError):
        raise CatalogError('API недоступен или вернул неподдерживаемый ответ.') from None


def magnit_product(item, code, location, observed):
    if str(item.get('storeCode')) != code or item.get('catalogType') != '2' or item.get('service') != 'express':
        raise CatalogError('Контекст магазина или канала в ответе Магнита изменился.')
    ident, name = item.get('id'), item.get('name')
    weighted = item.get('weighted') or {}
    is_weighted = weighted.get('isWeighted') is True
    amount = weighted.get('unitPrice') if is_weighted else item.get('price')
    basis = 'kg' if is_weighted and weighted.get('unitLabel') in ('1кг', '1 кг') else 'pack' if not is_weighted else 'unknown'
    if not isinstance(amount, (int, float)) or isinstance(amount, bool) or not math.isfinite(amount) or not 0 < amount < 100000000 or not ident or not isinstance(name, str):
        return None
    result = {'id': str(ident), 'store': 'magnit', 'name': name[:500], 'price': round(amount / 100, 2),
              'price_basis': basis, 'available': isinstance(item.get('quantity'), (int, float)) and item['quantity'] > 0,
              'observed_at': observed, 'location_name': location,
              'url': 'https://magnit.ru/product/' + str(ident) + '?' + urlencode({'shopCode': code, 'shopType': 'express', 'catalogType': '2'})}
    if not is_weighted:
        match = re.search(r'(\d+(?:[.,]\d+)?)\s*(кг|мл|шт|г|л)\b', name, re.I)
        if match:
            result.update(pack_value=float(match[1].replace(',', '.')), pack_unit=match[2].lower())
    return result


def collect_magnit(update=lambda **kw: None, requester=request_json, pause=time.sleep):
    point = requester('https://magnit.ru/webgate/shops/v1/shop_by_point?' + urlencode({'x': LAT, 'y': LON}))
    # The current API delegates this address to a partner webview. A nearby shop
    # is useful for browsing but MUST NOT be declared assigned to this address.
    if not isinstance(point, dict) or not isinstance(point.get('shops'), list):
        raise CatalogError('Изменился формат выбора точки доставки Магнита.')
    stores = requester('https://magnit.ru/webgate/v1/stores-facade/search/detail', {
        'filters': {'geo': {'typeName': 'box',
            'leftTopPoint': {'latitude': LAT + .03, 'longitude': LON - .03},
            'rightBottomPoint': {'latitude': LAT - .03, 'longitude': LON + .03}},
            'storeTypeListV2': ['MM']}, 'pagination': {'offset': 0, 'size': 200}})
    def distance(shop):
        coords = shop.get('coordinates') or {}
        try:
            return (float(coords['latitude']) - LAT) ** 2 + (.56 * (float(coords['longitude']) - LON)) ** 2
        except (ValueError, KeyError, TypeError):
            return float('inf')
    candidates = [s for s in stores.get('data', []) if s.get('isActive') is True and
                  s.get('storeTypeV2') == 'MM' and 'DELIVERY_TYPE_DELIVERY' in s.get('deliveryTypeList', []) and
                  re.fullmatch(r'\d{1,10}', str((s.get('externalId') or {}).get('storeCode', ''))) and
                  'москва' in str(s.get('address', '')).lower() and distance(s) < float('inf')]
    if not candidates:
        raise CatalogError('API не вернул ближайшие московские магазины Магнита.')
    shop = min(candidates, key=distance)
    code = str(shop['externalId']['storeCode'])
    products, offset, seen_offsets, totals = {}, 0, set(), []
    raw_count = skipped = duplicates = 0
    for page in range(1, 501):
        if offset in seen_offsets:
            raise CatalogError('API повторил страницу каталога. Обновление не применено.')
        seen_offsets.add(offset)
        answer = requester('https://middle-api.magnit.ru/v2/goods/search', {
            'cityId': '355', 'sort': {'order': 'desc', 'type': 'popularity'}, 'categories': [],
            'storeCode': code, 'storeType': 'express', 'catalogType': '2',
            'pagination': {'limit': 50, 'offset': offset}})
        items, pagination = answer.get('items'), answer.get('pagination')
        if not isinstance(items, list) or not isinstance(pagination, dict) or not isinstance(pagination.get('hasMore'), bool):
            raise CatalogError('API изменил формат страниц каталога.')
        total = pagination.get('totalCount')
        if not isinstance(total, int) or isinstance(total, bool) or not 0 <= total <= 200000:
            raise CatalogError('API не сообщил корректный размер каталога.')
        totals.append(total)
        observed = now()
        for item in items:
            raw_count += 1
            product = magnit_product(item, code, shop['address'], observed)
            if product:
                duplicates += product['id'] in products
                products[product['id']] = product
            else:
                skipped += 1
        update(pages=page, count=len(products), apiTotal=total, storeCode=code, storeAddress=shop['address'])
        if not pagination['hasMore']:
            break
        next_offset = pagination.get('nextOffset')
        if not isinstance(next_offset, int) or isinstance(next_offset, bool) or next_offset <= offset:
            raise CatalogError('API не сообщил следующую страницу. Обновление не применено.')
        offset = next_offset
        pause(1)
    else:
        raise CatalogError('Достигнут предел страниц. Каталог нельзя считать полным.')
    if not products:
        raise CatalogError('Магнит вернул пустой каталог.')
    coverage = {'allPagesLoaded': True, 'pages': page, 'apiTotal': totals[-1], 'rawItems': raw_count,
                'uniqueProducts': len(products), 'skipped': skipped, 'duplicates': duplicates,
                'totalChanged': len(set(totals)) > 1, 'countMatches': len(products) == totals[-1]}
    message = ('Все страницы доступной витрины загружены. ' +
        ('Число товаров совпало с ответом API. ' if coverage['countMatches'] else 'Число карточек отличается от счётчика API; полнота всех SKU не подтверждена. ') +
        'Точка выбрана по близости. API не подтвердил её для тестового адреса: цены доступны для просмотра, но не подставляются в сравнение доставки.')
    return {'data': {'format': 'korzina.catalog.v1', 'provider': 'Магнит · мобильный API', 'currency': 'RUB',
        'city': 'Москва', 'channel': 'store_delivery_reference', 'delivery_address': '',
        'collected_at': now(), 'complete': False, 'attribution': 'Цены: Магнит · витрина express · магазин ' + code,
        'attribution_url': 'https://magnit.ru/', 'products': list(products.values())},
        'fetchedAt': now(), 'stats': coverage, 'storeCode': code, 'storeAddress': shop['address'],
        'testAddress': TEST_ADDRESS, 'addressConfirmed': False, 'message': message}


def check_x5(store, requester=request_json):
    urls = {
        'pyaterochka': 'https://5d.5ka.ru/api/orders/v1/orders/stores/?' + urlencode({'lon': LON, 'lat': LAT}),
        'perekrestok': 'https://www.perekrestok.ru/api/customer/1.4.1.0/catalog/category',
    }
    try:
        requester(urls[store])
        message = 'Запрос ответил, но адресный каталог ещё не получен. Нужна проверка формата и сессии.'
        state = 'needs_session'
    except CatalogError as error:
        message, state = str(error), 'blocked'
    return {'id': store, 'name': NAMES[store], 'state': state, 'checkedAt': now(), 'count': 0,
            'message': message, 'dataAvailable': False, 'addressConfirmed': False}


class RetailerCatalogs:
    def __init__(self, path=None, requester=request_json, pause=time.sleep):
        self.lock = threading.RLock()
        self.path = Path(path) if path else ROOT / '.local' / 'retailer-catalogs.json'
        self.requester, self.pause = requester, pause
        self.active = False
        self.results = {}
        self.states = {s: {'id': s, 'name': n, 'state': 'not_loaded', 'count': 0, 'dataAvailable': False} for s, n in NAMES.items()}
        if self.path.is_file():
            try:
                saved = json.loads(self.path.read_text())
                self.results = saved.get('catalogs', {})
                for entry in saved.get('stores', []):
                    if entry.get('id') in self.states:
                        self.states[entry['id']] = entry
            except (OSError, ValueError, TypeError):
                pass
        # A browser observation is a dated snapshot, not an API session. Keep it
        # available after a failed API probe without changing its observation date.
        if path is None:
            try:
                published = json.loads((ROOT / 'retailer-catalogs-snapshot.json').read_text())
                for store, result in published.get('catalogs', {}).items():
                    old = self.results.get(store, {})
                    if result.get('collectionMethod') == 'browser_observation' and result.get('fetchedAt', '') > old.get('fetchedAt', ''):
                        self.results[store] = result
                        self.states[store] = next(s for s in published['stores'] if s['id'] == store)
            except (OSError, ValueError, TypeError, StopIteration):
                pass

    def status(self):
        with self.lock:
            return json.loads(json.dumps({'running': self.active, 'testAddress': TEST_ADDRESS, 'stores': list(self.states.values())}))

    def result(self, store):
        with self.lock:
            return self.results.get(store)

    def start(self):
        with self.lock:
            if self.active:
                return self.status()
            self.active = True
            for entry in self.states.values():
                entry.update(state='loading', checkedAt=now(), error=None)
        threading.Thread(target=self.refresh, daemon=True).start()
        return self.status()

    def refresh(self):
        def update(**values):
            with self.lock:
                self.states['magnit'].update(values)
        try:
            with ThreadPoolExecutor(max_workers=3) as pool:
                futures = {s: pool.submit(check_x5, s, self.requester) for s in ('pyaterochka', 'perekrestok')}
                future_magnit = pool.submit(collect_magnit, update, self.requester, self.pause)
                for store, future in futures.items():
                    with self.lock:
                        checked = future.result()
                        previous = self.results.get(store)
                        if previous and previous.get('collectionMethod') == 'browser_observation':
                            checked.update(state='browser_observed', dataAvailable=True,
                                count=len(previous['data']['products']), fetchedAt=previous['fetchedAt'],
                                addressConfirmed=previous['addressConfirmed'], storeAddress=previous['testAddress'],
                                error=checked['message'], message=previous['message'])
                        self.states[store] = checked
                with self.lock:
                    self.states['samokat'] = {'id': 'samokat', 'name': NAMES['samokat'], 'state': 'authorization_required',
                        'count': 0, 'dataAvailable': False, 'addressConfirmed': False,
                        'message': 'Официальный API требует входа. Приложение «Корзина» отклонено сервером Самоката; каталог не получен.'}
                try:
                    result = future_magnit.result()
                    with self.lock:
                        self.results['magnit'] = result
                        self.states['magnit'].update(state='reference_loaded', count=len(result['data']['products']),
                            dataAvailable=True, checkedAt=now(), fetchedAt=result['fetchedAt'],
                            addressConfirmed=False, message=result['message'], coverage=result['stats'])
                except Exception as error:
                    with self.lock:
                        self.states['magnit'].update(state='error', error=str(error) if isinstance(error, CatalogError) else 'Не удалось обновить каталог.',
                            message='Последняя успешная выгрузка сохранена с прежней датой.',
                            dataAvailable='magnit' in self.results,
                            count=len(self.results.get('magnit', {}).get('data', {}).get('products', [])))
            self.path.parent.mkdir(parents=True, exist_ok=True)
            content = {**self.status(), 'running': False, 'catalogs': self.results}
            temp = self.path.with_suffix('.tmp')
            temp.write_text(json.dumps(content, ensure_ascii=False))
            temp.replace(self.path)
        finally:
            with self.lock:
                self.active = False


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=ROOT / '.local' / 'retailer-catalogs.json')
    args = parser.parse_args()
    catalogs = RetailerCatalogs(args.output)
    catalogs.active = True
    catalogs.refresh()
    print(json.dumps(catalogs.status(), ensure_ascii=False))
