import unittest
from unittest.mock import patch
import provider_feed as p

class FeedTests(unittest.TestCase):
    def test_only_selected_provider_https_domains_are_accepted(self):
        for url in ['http://shopoclick.ru/data', 'https://shopoclick.ru.evil.test/data', 'https://127.0.0.1/data', 'https://secret@shopoclick.ru/data', 'https://shopoclick.ru:444/data']:
            with self.assertRaises(p.FeedError):
                p.validate_url('shopoclick', url)

    @patch.object(p.socket, 'getaddrinfo', return_value=[(2, 1, 6, '', ('127.0.0.1', 443))])
    def test_private_dns_result_is_rejected(self, resolve):
        with self.assertRaises(p.FeedError):
            p.validate_url('shopoclick', 'https://shopoclick.ru/data')

    @patch.object(p, 'download_feed', return_value={'products': []})
    def test_status_never_contains_access_credentials(self, download):
        f = p.ProviderFeed()
        f.configure('shopoclick', 'https://shopoclick.ru/data?key=private', 'private-token')
        self.assertNotIn('private', str(f.status()))
        self.assertNotIn('private', str(f.latest))
        f.refresh()
        self.assertEqual(download.call_args.args[2], 'private-token')
        f.clear()
        self.assertFalse(f.status()['configured'])

    @patch.object(p, 'download_feed', return_value={'products': []})
    def test_public_example_is_marked_by_server(self, download):
        f = p.ProviderFeed()
        self.assertTrue(f.configure('shopoclick', p.EXAMPLE)['example'])

    @patch.object(p, 'download_feed', return_value={'products': []})
    def test_failed_refresh_removes_cached_snapshot(self, download):
        f = p.ProviderFeed()
        f.configure('shopoclick', p.EXAMPLE)
        download.side_effect = p.FeedError('offline')
        with self.assertRaises(p.FeedError):
            f.refresh()
        self.assertIsNone(f.latest)
        self.assertTrue(f.status()['configured'])

if __name__ == '__main__':
    unittest.main()
