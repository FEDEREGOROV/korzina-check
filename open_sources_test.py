import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import open_sources as s

class OpenSourceTests(unittest.TestCase):
    def test_tracker_preserves_aggregate_vs_individual_store(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'test.db'
            with sqlite3.connect(path) as db:
                db.execute('CREATE TABLE prices(date TEXT,store TEXT,name TEXT,price_discount REAL,price_regular REAL)')
                db.execute("INSERT INTO prices VALUES('2026-12-02','Магнит у дома','Товар',99,120)")
                db.execute('CREATE TABLE store_breakdown(date TEXT,parent TEXT,sub TEXT,name TEXT,price_discount REAL,price_regular REAL)')
                db.execute("INSERT INTO store_breakdown VALUES('2026-12-02','Магнит у дома','Тестовый магазин','Товар',105,120)")
            result = s.read_tracker(path.read_bytes())
        self.assertEqual(result['data']['channel'], 'unknown')
        products = result['data']['products']
        self.assertEqual(len(products), 2)
        self.assertTrue(products[0]['aggregate'])
        self.assertFalse(products[1]['aggregate'])
        self.assertEqual(products[1]['location_name'], 'Тестовый магазин')
        self.assertEqual(products[0]['observed_at'], '2026-12-02')

    def test_invalid_sqlite_is_rejected(self):
        with self.assertRaises(s.SourceError):
            s.read_tracker(b'not a database')

    @patch.object(s, 'get_json')
    def test_repository_availability_is_not_catalog_connection(self, get):
        get.return_value = {'archived': True, 'pushed_at': '2026-03-08'}
        result = s.OpenSources().check_one({'id': 'oi-pyaterochka'})
        self.assertEqual(result['state'], 'code_only')
        self.assertTrue(result['archived'])
        self.assertFalse(result['catalogLoaded'])

    @patch.object(s, 'get_json', side_effect=s.SourceError('HTTP 403'))
    def test_error_does_not_claim_source_available(self, get):
        result = s.OpenSources().check_one({'id': 'openprices'})
        self.assertEqual(result['state'], 'error')

    @patch.object(s, 'get_json')
    def test_open_prices_filters_moscow_and_strips_receipt_fields(self, get):
        get.side_effect = [
            {'pages': 1, 'items': [{'id': 7, 'osm_address_city': 'Москва', 'osm_name': 'Перекрёсток'}, {'id': 8, 'osm_address_city': None, 'osm_name': 'Магнит'}]},
            {'pages': 1, 'items': [{'id': 1, 'price': 100, 'currency': 'RUB', 'product_name': 'Чай', 'date': '2025-09-28', 'owner': 'private'}]},
        ]
        result = s.open_prices()
        self.assertEqual(result['stats']['observations'], 1)
        self.assertEqual(result['stats']['locations'], 1)
        self.assertEqual(result['data']['channel'], 'retail_observation')
        self.assertNotIn('private', str(result))

if __name__ == '__main__':
    unittest.main()
