"""Local, read-only source diagnostics. No passwords, cookies or external dependencies."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse, urljoin, parse_qs
from samokat_client import SamokatClient, ConnectionError as SamokatError
from provider_feed import ProviderFeed, FeedError
from open_sources import OpenSources, SourceError, read_tracker
from retailer_catalogs import RetailerCatalogs
import mimetypes
import gzip
import json
import re
import subprocess
import threading
import uuid

ROOT = Path(__file__).resolve().parent
HOST, PORT = '127.0.0.1', 4318
ORIGIN = f'http://{HOST}:{PORT}'
SOURCES = [
    {'id': 'pyaterochka', 'name': 'Пятёрочка', 'root': 'https://5ka.ru/', 'catalog': 'https://5ka.ru/catalog/'},
    {'id': 'magnit', 'name': 'Магнит', 'root': 'https://magnit.ru/', 'catalog': 'https://magnit.ru/catalog'},
    {'id': 'perekrestok', 'name': 'Перекрёсток', 'root': 'https://www.perekrestok.ru/', 'catalog': 'https://www.perekrestok.ru/cat'},
    {'id': 'samokat', 'name': 'Самокат', 'root': 'https://samokat.ru/', 'catalog': 'https://samokat.ru/'},
]
JOBS, LOCK = {}, threading.Lock()
MAX_BYTES = 8 * 1024 * 1024
SAMOKAT = SamokatClient()
FEED = ProviderFeed()
OPEN_SOURCES = OpenSources()
RETAILER_CATALOGS = RetailerCatalogs()
STATIC_FILES = {'index.html','styles.css','app.js','core.js','receipt.js','catalog.js','catalog-ui.js','favicon.svg',
                'tesseract.min.js','worker.min.js','rus.traineddata.gz','eng.traineddata.gz','shopoclick-example.json'}
STATIC_FILES.update({'open-sources.json','open-sources-ui.js','collector-imports.js','open-prices.js'})
STATIC_FILES.update({'retailer-catalogs-ui.js','retailer-catalogs-snapshot.json'})
STATIC_FILES.update({'multi-store.js','multi-store-ui.js'})
STATIC_FILES.update(p.name for p in ROOT.glob('tesseract-core*') if p.suffix in ('.js','.wasm'))

def now():
    return datetime.now(timezone.utc).isoformat()

def network_state():
    # A tunnel interface is evidence of routing, not proof of which VPN is enabled.
    try:
        result = subprocess.run(['/sbin/route', '-n', 'get', 'default'], capture_output=True, text=True, timeout=3)
        match = re.search(r'interface:\s*(\S+)', result.stdout)
        return {'interface': match[1] if match else None, 'checkedAt': now()}
    except (OSError, subprocess.SubprocessError):
        return {'interface': None, 'checkedAt': now()}

def fetch(url):
    started = now()
    try:
        response = urlopen(Request(url, headers={'User-Agent': 'KorzinaSourceCheck/1.0', 'Accept': 'application/json,text/html', 'Accept-Encoding': 'gzip'}), timeout=18)
    except HTTPError as error:
        response = error
    except (URLError, OSError, TimeoutError) as error:
        return {'url': url, 'status': 0, 'checkedAt': started, 'error': str(error.reason if isinstance(error, URLError) else error)[:200], 'body': ''}
    with response:
        body = response.read(MAX_BYTES + 1)
        truncated = len(body) > MAX_BYTES
        if truncated:
            body = body[:MAX_BYTES]
        try:
            if body[:2] == b'\x1f\x8b':
                # Bound decompression too: a remote source must not exhaust local memory.
                import io
                with gzip.GzipFile(fileobj=io.BytesIO(body)) as stream:
                    body = stream.read(MAX_BYTES + 1)
                truncated = truncated or len(body) > MAX_BYTES
                body = body[:MAX_BYTES]
        except (OSError, EOFError):
            return {'url': url, 'status': response.code, 'checkedAt': started, 'body': '', 'error': 'Повреждённый или слишком большой ответ источника.'}
        return {'url': url, 'status': response.code, 'checkedAt': started, 'body': body.decode('utf-8', 'replace'), 'truncated': truncated}

def decode_nuxt(values):
    """Decode the JSON reference table without executing remote JavaScript."""
    memo = {}
    def resolve(index, depth=0):
        if not isinstance(index, int) or index < 0 or index >= len(values) or depth > 80:
            return None
        if index in memo:
            return memo[index]
        value = values[index]
        if isinstance(value, dict):
            out = {}; memo[index] = out
            for key, ref in value.items():
                out[key] = resolve(ref, depth + 1)
            return out
        if isinstance(value, list):
            if value and isinstance(value[0], str):
                if value[0] in ('Reactive', 'ShallowReactive', 'Ref', 'ShallowRef') and len(value) > 1:
                    return resolve(value[1], depth + 1)
                return None
            out = []; memo[index] = out
            out.extend(resolve(ref, depth + 1) for ref in value)
            return out
        return value
    return resolve(0)

def extract_products(html, base_url):
    products, seen, contexts = {}, set(), []
    def walk(value, depth=0):
        if depth > 70 or not isinstance(value, (dict, list)) or id(value) in seen:
            return
        seen.add(id(value))
        if isinstance(value, list):
            for child in value:
                walk(child, depth + 1)
            return
        name = value.get('title') or value.get('name')
        raw_price = value.get('price')
        offers = value.get('offers')
        if raw_price is None and isinstance(offers, dict):
            raw_price = offers.get('price')
        if isinstance(raw_price, dict):
            raw_price = raw_price.get('regular') or raw_price.get('value')
        try:
            price = float(str(raw_price).replace(',', '.'))
        except (TypeError, ValueError):
            price = 0
        if isinstance(name, str) and 0 < price < 1000000:
            link = value.get('link') or value.get('url') or ''
            url = urljoin(base_url, link) if isinstance(link, str) else base_url
            if urlparse(url).hostname != urlparse(base_url).hostname:
                url = base_url
            key = str(value.get('id') or value.get('plu') or name)
            products[key] = {'id': key, 'name': name[:400], 'price': round(price, 2), 'url': url}
        if isinstance(value.get('address'), str) and any(k in value for k in ('storeCode', 'externalId', 'storeType', 'coordinates')):
            contexts.append(value['address'][:350])
        for child in value.values():
            walk(child, depth + 1)
    for tag in re.finditer(r'<script\b([^>]*)>(.*?)</script>', html, re.I | re.S):
        attrs, content = tag.groups()
        if not re.search(r'application/(?:ld\+)?json|__NUXT_DATA__|__NEXT_DATA__', attrs, re.I):
            continue
        try:
            data = json.loads(content)
            if '__NUXT_DATA__' in attrs and isinstance(data, list):
                data = decode_nuxt(data)
            walk(data)
        except (ValueError, RecursionError, TypeError):
            continue
    return list(products.values()), sorted(set(contexts))

def public_result(response):
    body = response['body']
    reason = response.get('error', '')
    if 'Проверьте настройки интернета и VPN' in body:
        reason = 'Источник сообщает: «Проверьте настройки интернета и VPN».'
    elif 'id="captcha_root"' in body.lower() or 'проверку, чтобы получить доступ' in body.lower() or 'разверните картинку горизонтально' in body.lower():
        reason = 'Источник запросил проверку браузера / CAPTCHA.'
    elif response['status'] in (401, 403):
        reason = 'Доступ к этому запросу не разрешён. По одному коду нельзя определить причину.'
    elif response['status'] >= 400:
        reason = 'Источник вернул ошибку HTTP.'
    elif not reason:
        reason = 'Ответ получен. Это ещё не подтверждение цен доставки для вашего адреса.'
    return {k: response[k] for k in ('url', 'status', 'checkedAt')} | {'message': reason}

def check_source(source, refresh):
    response = fetch(source['root'])
    responses = [public_result(response)]
    products, contexts = [], []
    if refresh and response['status'] == 200 and not response.get('truncated'):
        products, contexts = extract_products(response['body'], source['root'])
        if source['catalog'] != source['root']:
            catalog = fetch(source['catalog'])
            responses.append(public_result(catalog))
            if catalog['status'] == 200 and not catalog.get('truncated'):
                extra, extra_contexts = extract_products(catalog['body'], source['catalog'])
                products = list({p['id']: p for p in products + extra}.values())
                contexts = sorted(set(contexts + extra_contexts))
    if source['id'] == 'samokat':
        metadata = fetch('https://ai.samokat.ru/.well-known/oauth-protected-resource/mcp')
        responses.append(public_result(metadata))
    return {'id': source['id'], 'name': source['name'], 'checks': responses,
            'products': products, 'count': len(products), 'contexts': contexts,
            'complete': False, 'deliveryAddressConfirmed': False,
            'state': 'partial' if products else 'blocked' if response['status'] != 200 else 'needs_connection',
            'note': 'Фрагмент публичной витрины. Адрес доставки не подтверждён; для расчёта выгоды не используется.' if products else
                    'Каталог товаров не получен. Успешный ответ страницы или OAuth не считается загрузкой каталога.'}

def run_job(job_id, refresh):
    try:
        with ThreadPoolExecutor(max_workers=4) as pool:
            futures = {pool.submit(check_source, source, refresh): source for source in SOURCES}
            from concurrent.futures import as_completed
            for future in as_completed(futures):
                source = futures[future]
                try:
                    result = future.result()
                except Exception as error:
                    result = {'id': source['id'], 'name': source['name'], 'state': 'error', 'count': 0, 'checks': [], 'products': [], 'note': type(error).__name__}
                with LOCK:
                    JOBS[job_id]['sources'].append(result)
        with LOCK:
            JOBS[job_id]['status'] = 'done'
            JOBS[job_id]['finishedAt'] = now()
    except Exception:
        with LOCK:
            JOBS[job_id]['status'] = 'error'

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def send_json(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def local_request(self):
        return self.headers.get('Host') == f'{HOST}:{PORT}' and self.headers.get('Origin', ORIGIN) == ORIGIN

    def do_GET(self):
        if not self.local_request():
            self.send_json(403, {'error': 'Разрешён только локальный доступ.'}); return
        path = urlparse(self.path).path
        if path == '/api/retailer-catalogs/status':
            self.send_json(200, RETAILER_CATALOGS.status()); return
        if path == '/api/retailer-catalogs/data':
            store = parse_qs(urlparse(self.path).query).get('store', [''])[0]
            result = RETAILER_CATALOGS.result(store)
            self.send_json(200 if result else 404, result or {'error': 'Каталог этого магазина не получен.'}); return
        if path == '/api/open-sources/status':
            self.send_json(200, OPEN_SOURCES.list()); return
        if path == '/api/feed/status':
            self.send_json(200, FEED.status()); return
        if path == '/api/feed/data':
            with FEED.lock:
                latest = FEED.latest
            self.send_json(200 if latest else 404, latest or {'error': 'Каталог ещё не загружен.'}); return
        if path == '/api/samokat/status':
            self.send_json(200, SAMOKAT.status()); return
        if path == '/oauth/samokat/callback':
            try:
                SAMOKAT.complete(parse_qs(urlparse(self.path).query, max_num_fields=12))
                SAMOKAT.last_error = ''
            except SamokatError as error:
                SAMOKAT.last_error = str(error)
            except Exception:
                SAMOKAT.last_error = 'Не удалось завершить подключение. Повторите вход.'
            self.send_response(303)
            self.send_header('Location', '/diagnostics.html#samokat-connection')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Referrer-Policy', 'no-referrer')
            self.send_header('Content-Length', '0')
            self.end_headers(); return
        if path.startswith('/api/jobs/'):
            with LOCK:
                result = JOBS.get(path.rsplit('/', 1)[-1])
                snapshot = json.loads(json.dumps(result)) if result else None
            self.send_json(200 if snapshot else 404, snapshot or {'error': 'Проверка не найдена.'}); return
        filename = 'diagnostics.html' if path in ('/', '/diagnostics.html') else path.lstrip('/')
        if filename != 'diagnostics.html' and filename not in STATIC_FILES:
            self.send_json(404, {'error': 'Не найдено.'}); return
        body = (ROOT / filename).read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', mimetypes.guess_type(filename)[0] or 'application/octet-stream')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def do_POST(self):
        if not self.local_request() or self.headers.get('X-Korzina-Local') != '1':
            self.send_json(403, {'error': 'Запрос должен исходить из локальной панели.'}); return
        if self.path == '/api/retailer-catalogs/refresh':
            self.send_json(202, RETAILER_CATALOGS.start()); return
        if self.path.startswith('/api/open-sources/'):
            try:
                if self.path == '/api/open-sources/check':
                    self.send_json(200, OPEN_SOURCES.check_all())
                elif self.path == '/api/open-sources/openprices':
                    self.send_json(200, OPEN_SOURCES.load_prices())
                elif self.path == '/api/open-sources/tracker-import':
                    length = int(self.headers.get('Content-Length', '0'))
                    if not 0 < length <= 32 * 1024 * 1024:
                        raise SourceError('Нужна база SQLite размером до 32 МБ.')
                    self.send_json(200, read_tracker(self.rfile.read(length)))
                else:
                    self.send_json(404, {'error': 'Не найдено.'})
            except SourceError as error:
                self.send_json(502, {'error': str(error)})
            except (TypeError, ValueError, KeyError):
                self.send_json(502, {'error': 'Источник вернул неподдерживаемые данные.'})
            return
        if self.path.startswith('/api/feed/'):
            try:
                if self.path == '/api/feed/configure':
                    length = int(self.headers.get('Content-Length', '0'))
                    if not 0 < length <= 16384:
                        raise FeedError('Параметры подключения слишком большие или отсутствуют.')
                    config = json.loads(self.rfile.read(length))
                    self.send_json(200, FEED.configure(config.get('provider'), config.get('url'), config.get('token','')))
                elif self.path == '/api/feed/refresh':
                    self.send_json(200, FEED.refresh())
                elif self.path == '/api/feed/clear':
                    FEED.clear(); self.send_json(200, {'cleared': True})
                else:
                    self.send_json(404, {'error': 'Не найдено.'})
            except (FeedError, ValueError, TypeError, AttributeError) as error:
                message = str(error) if isinstance(error, FeedError) else 'Некорректные параметры подключения.'
                self.send_json(400, {'error': message})
            return
        if self.path == '/api/samokat/connect':
            try:
                self.send_json(200, {'url': SAMOKAT.begin()})
            except SamokatError as error:
                self.send_json(502, {'error': str(error)})
            return
        if self.path == '/api/samokat/disconnect':
            self.send_json(200, SAMOKAT.disconnect()); return
        if self.path not in ('/api/check', '/api/refresh'):
            self.send_json(404, {'error': 'Не найдено.'}); return
        with LOCK:
            active = next((job for job in JOBS.values() if job['status'] == 'running'), None)
            if active:
                self.send_json(409, {'error': 'Дождитесь текущей проверки.'}); return
            job_id = uuid.uuid4().hex
            JOBS[job_id] = {'id': job_id, 'status': 'running', 'mode': self.path.rsplit('/', 1)[-1], 'startedAt': now(), 'network': network_state(), 'sources': []}
            for key in list(JOBS)[:-12]:
                JOBS.pop(key, None)
        threading.Thread(target=run_job, args=(job_id, self.path == '/api/refresh'), daemon=True).start()
        self.send_json(202, {'id': job_id})

if __name__ == '__main__':
    import sys
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f'Панель источников: {ORIGIN}/diagnostics.html', flush=True)
    print('Запросы выполняются только после нажатия кнопки. Остановка: Ctrl+C.', flush=True)
    if '--open' in sys.argv:
        import webbrowser
        threading.Timer(0.5, lambda: webbrowser.open(f'{ORIGIN}/diagnostics.html')).start()
    server.serve_forever()
