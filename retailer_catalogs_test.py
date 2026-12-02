import json
import tempfile
import unittest
from pathlib import Path
from retailer_catalogs import collect_magnit, magnit_product, RetailerCatalogs, CatalogError

SHOP = {'address': 'г Москва, ул Петра Кончаловского, д 7 к 1',
        'coordinates': {'latitude': 55.688799, 'longitude': 37.639621},
        'isActive': True, 'storeTypeV2': 'MM', 'deliveryTypeList': ['DELIVERY_TYPE_DELIVERY'],
        'externalId': {'storeCode': '371089'}}


def item(ident='1', **values):
    return {'id': ident, 'name': 'Молоко 900мл', 'storeCode': '371089', 'service': 'express',
            'catalogType': '2', 'price': 9999, 'quantity': 4, 'weighted': {'isWeighted': False}, **values}


def requester(pages):
    pending = iter(pages)
    def request(url, body=None):
        if 'shop_by_point' in url:
            return {'shops': [], 'webview': 'https://partner.eda.yandex.net/'}
        if 'stores-facade' in url:
            return {'data': [SHOP]}
        if body['pagination']['offset'] == 0:
            assert body['categories'] == []
        return next(pending)
    return request


class RetailerTests(unittest.TestCase):
    def test_mobile_prices_are_kopecks_and_weighted_price_is_per_kg(self):
        packed = magnit_product(item(), '371089', SHOP['address'], '2026-12-02T08:00:00Z')
        self.assertEqual(packed['price'], 99.99)
        weighted = magnit_product(item(price=11499, weighted={'isWeighted': True, 'shelfWeight': 500,
                                    'unitLabel': '1кг', 'unitPrice': 22999}), '371089', SHOP['address'], '')
        self.assertEqual(weighted['price'], 229.99)
        self.assertEqual(weighted['price_basis'], 'kg')

    def test_all_pages_follow_api_cursor_not_page_size_and_do_not_invent_address(self):
        seen = []
        base = requester([
            {'items': [item()], 'pagination': {'hasMore': True, 'nextOffset': 51, 'totalCount': 3}},
            {'items': [item('2')], 'pagination': {'hasMore': False, 'totalCount': 3}}])
        def request(url, body=None):
            if body and 'pagination' in body and 'categories' in body:
                seen.append(body['pagination']['offset'])
            return base(url, body)
        result = collect_magnit(requester=request, pause=lambda _: None)
        self.assertEqual(seen, [0, 51])
        self.assertTrue(result['stats']['allPagesLoaded'])
        self.assertFalse(result['stats']['countMatches'])
        self.assertEqual(len(result['data']['products']), 2)
        self.assertEqual(result['data']['delivery_address'], '')
        self.assertFalse(result['addressConfirmed'])
        self.assertFalse(result['data']['complete'])
        self.assertNotEqual(result['data']['channel'], 'retailer_delivery')

    def test_bad_cursor_or_changed_store_cannot_complete_collection(self):
        for answer in [
            {'items': [item()], 'pagination': {'hasMore': True, 'nextOffset': 0, 'totalCount': 4}},
            {'items': [item(storeCode='999999')], 'pagination': {'hasMore': False, 'totalCount': 1}},
        ]:
            with self.assertRaises(CatalogError):
                collect_magnit(requester=requester([answer]), pause=lambda _: None)

    def test_failed_refresh_keeps_old_date_instead_of_publishing_partial_catalog(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'catalog.json'
            old = {'data': {'products': [item()]}, 'fetchedAt': '2026-12-01T10:00:00Z'}
            path.write_text(json.dumps({'stores': [], 'catalogs': {'magnit': old}}))
            def blocked(*args):
                raise CatalogError('API вернул HTTP 403.')
            catalogs = RetailerCatalogs(path, requester=blocked, pause=lambda _: None)
            catalogs.refresh()
            self.assertEqual(catalogs.result('magnit'), old)
            self.assertEqual(catalogs.states['magnit']['state'], 'error')
            self.assertEqual(json.loads(path.read_text())['catalogs']['magnit']['fetchedAt'], old['fetchedAt'])

    def test_api_failure_preserves_dated_browser_observations(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'catalog.json'
            old = {'data': {'products': [item()]}, 'fetchedAt': '2026-12-01T10:00:00Z',
                   'collectionMethod': 'browser_observation', 'addressConfirmed': True,
                   'testAddress': 'Москва, Тестовая, 1', 'message': 'Часть каталога; автообновления нет.'}
            path.write_text(json.dumps({'stores': [], 'catalogs': {'pyaterochka': old}}))
            def blocked(*args):
                raise CatalogError('API вернул HTTP 403.')
            catalogs = RetailerCatalogs(path, requester=blocked, pause=lambda _: None)
            catalogs.refresh()
            state = catalogs.states['pyaterochka']
            self.assertTrue(state['dataAvailable'])
            self.assertEqual(state['state'], 'browser_observed')
            self.assertEqual(state['fetchedAt'], old['fetchedAt'])
            self.assertIn('403', state['error'])
            self.assertEqual(catalogs.result('pyaterochka'), old)


if __name__ == '__main__':
    unittest.main()
