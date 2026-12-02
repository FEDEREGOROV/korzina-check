"""Read JSON feeds issued by a price provider. Configuration and keys are memory-only."""
import gzip
import io
import ipaddress
import json
import socket
import threading
from datetime import datetime, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

PROVIDERS = {'shopoclick': 'shopoclick.ru', 'parseapp': 'parseapp.info', 'webparsing': 'webparsing.ru'}
EXAMPLE = 'https://shopoclick.ru/content/dannye/primer.json'
MAX_BYTES = 64 * 1024 * 1024


class FeedError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def validate_url(provider, url):
    u = urlparse(url)
    domain = PROVIDERS.get(provider)
    host = u.hostname or ''
    if not domain or u.scheme != 'https' or u.username or u.password or u.port not in (None, 443) or not (host == domain or host.endswith('.' + domain)):
        raise FeedError('Нужна HTTPS-ссылка на выгрузку выбранного поставщика. Другой домен подключается после проверки документации.')
    try:
        addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
            raise FeedError('Внутренние сетевые адреса не поддерживаются.')
    except OSError:
        raise FeedError('Не удалось найти сервер поставщика.') from None


def download_feed(provider, url, token=''):
    validate_url(provider, url)
    headers = {'Accept': 'application/json', 'Accept-Encoding': 'gzip', 'User-Agent': 'KorzinaFeed/1.0'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    try:
        with build_opener(NoRedirect).open(Request(url, headers=headers), timeout=30) as response:
            raw = response.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                raise FeedError('Выгрузка больше 64 МБ.')
            if raw[:2] == b'\x1f\x8b':
                with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
                    raw = stream.read(MAX_BYTES + 1)
                if len(raw) > MAX_BYTES:
                    raise FeedError('Распакованный каталог больше 64 МБ.')
            data = json.loads(raw)
            if not isinstance(data, dict):
                raise FeedError('Поставщик вернул другой формат: нужен JSON-объект.')
            return data
    except HTTPError as error:
        raise FeedError(f'Поставщик вернул HTTP {error.code}. Проверьте доступ и документацию.') from None
    except (URLError, OSError, ValueError, EOFError):
        # Do not expose a URL containing a private feed token in exception text.
        raise FeedError('Не удалось загрузить JSON поставщика. Проверьте ссылку и доступ.') from None


class ProviderFeed:
    def __init__(self):
        self.lock = threading.Lock()
        self.config = None
        self.latest = None

    def configure(self, provider, url, token=''):
        if not isinstance(url, str) or not isinstance(token, str) or len(url)>4096 or len(token)>8192 or '\n' in token or '\r' in token:
            raise FeedError('Некорректные параметры доступа.')
        data = download_feed(provider, url, token)
        example = url == EXAMPLE
        with self.lock:
            self.config = {'provider': provider, 'url': url, 'token': token, 'example': example}
            self.latest = self.wrap(data, example)
            return self.latest

    @staticmethod
    def wrap(data, example):
        return {'data': data, 'example': example, 'fetchedAt': datetime.now(timezone.utc).isoformat()}

    def refresh(self):
        with self.lock:
            config = dict(self.config) if self.config else None
        if not config:
            raise FeedError('Сначала подключите ссылку поставщика.')
        try:
            data = download_feed(config['provider'], config['url'], config['token'])
        except FeedError:
            with self.lock:
                if self.config == config:
                    self.latest = None
            raise
        with self.lock:
            if self.config != config:
                raise FeedError('Подключение изменилось во время обновления. Повторите запрос.')
            self.latest = self.wrap(data, config['example'])
            return self.latest

    def status(self):
        with self.lock:
            return {'configured': bool(self.config), 'provider': self.config['provider'] if self.config else None,
                    'example': self.config['example'] if self.config else False}

    def clear(self):
        with self.lock:
            self.config = self.latest = None
