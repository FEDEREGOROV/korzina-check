import base64
import hashlib
import time
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse
import samokat_client as s


def metadata(url, *args, **kwargs):
    if url == s.CLIENT_ID:
        return {'client_id': s.CLIENT_ID, 'redirect_uris': [s.REDIRECT_URI]}
    return {'issuer': s.ISSUER, 'authorization_endpoint': s.ISSUER + '/oauth2/authorize',
            'client_id_metadata_document_supported': True, 'code_challenge_methods_supported': ['S256']}


class OAuthTests(unittest.TestCase):
    @patch.object(s, 'probe_client')
    @patch.object(s, 'request_json', side_effect=metadata)
    def test_pkce_read_scope_and_state(self, request, probe):
        client = s.SamokatClient()
        query = parse_qs(urlparse(client.begin()).query)
        self.assertEqual(query['scope'], [s.SCOPE])
        self.assertEqual(query['resource'], [s.RESOURCE])
        verifier = client.pending[query['state'][0]]['verifier']
        expected = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode()
        self.assertEqual(query['code_challenge'], [expected])
        self.assertNotIn(verifier, str(query))

    @patch.object(s, 'probe_client', side_effect=s.ConnectionError('Клиент отклонён'))
    @patch.object(s, 'request_json', side_effect=metadata)
    def test_rejected_client_has_no_pending_login(self, request, probe):
        client = s.SamokatClient()
        with self.assertRaises(s.ConnectionError):
            client.begin()
        self.assertEqual(client.pending, {})
        self.assertEqual(client.status()['error'], 'Клиент отклонён')

    def test_invalid_state_does_not_exchange_code(self):
        with patch.object(s, 'request_json') as request:
            with self.assertRaises(s.ConnectionError):
                s.SamokatClient().complete({'state': ['wrong'], 'code': ['private-code'], 'iss': [s.ISSUER]})
            request.assert_not_called()

    def test_expired_state_is_consumed(self):
        client = s.SamokatClient()
        client.pending['old'] = {'verifier': 'test', 'until': time.time() - 1}
        with self.assertRaises(s.ConnectionError):
            client.complete({'state': ['old']})
        self.assertEqual(client.pending, {})

    @patch.object(s.SamokatClient, 'discover_tools')
    @patch.object(s, 'request_json')
    def test_valid_callback_is_single_use_and_status_has_no_secrets(self, request, discover):
        request.return_value = {'access_token': 'private-token', 'token_type': 'Bearer', 'scope': s.SCOPE, 'expires_in': 300}
        client = s.SamokatClient()
        client.pending['valid'] = {'verifier': 'private-verifier', 'until': time.time() + 60}
        query = {'state': ['valid'], 'code': ['private-code'], 'iss': [s.ISSUER]}
        client.complete(query)
        self.assertTrue(client.status()['connected'])
        self.assertNotIn('private-', str(client.status()))
        self.assertEqual(request.call_args.args[1]['code_verifier'], 'private-verifier')
        with self.assertRaises(s.ConnectionError):
            client.complete(query)
        discover.assert_called_once()

    def test_foreign_issuer_is_rejected(self):
        client = s.SamokatClient()
        client.pending['valid'] = {'verifier': 'test', 'until': time.time() + 60}
        with patch.object(s, 'request_json') as request:
            with self.assertRaises(s.ConnectionError):
                client.complete({'state': ['valid'], 'iss': ['https://other.invalid'], 'code': ['code']})
            request.assert_not_called()

    def test_broader_scope_is_not_stored(self):
        client = s.SamokatClient()
        with self.assertRaises(s.ConnectionError):
            client.save_tokens({'access_token': 'secret', 'token_type': 'Bearer', 'scope': s.SCOPE + ' mcp.samokat.cart:update'})
        self.assertFalse(client.status()['connected'])

    def test_mutation_tools_are_rejected_before_network(self):
        client = s.SamokatClient()
        client.tools['cart_add_to_cart'] = {}
        with patch.object(client, 'rpc') as rpc:
            with self.assertRaises(s.ConnectionError):
                client.call_read_tool('cart_add_to_cart', {})
            rpc.assert_not_called()

    @patch.object(s, 'request_json')
    def test_refresh_preserves_refresh_token_and_resource(self, request):
        client = s.SamokatClient()
        client.save_tokens({'access_token': 'expired', 'refresh_token': 'refresh', 'token_type': 'Bearer', 'expires_in': 0})
        request.return_value = {'access_token': 'new', 'token_type': 'Bearer', 'expires_in': 100}
        self.assertEqual(client.access_token(), 'new')
        self.assertEqual(client.tokens['refresh_token'], 'refresh')
        self.assertEqual(request.call_args.args[1]['resource'], s.RESOURCE)

    @patch.object(s, 'request_json', side_effect=s.ConnectionError('offline'))
    def test_disconnect_clears_credentials_even_when_revoke_fails(self, request):
        client = s.SamokatClient()
        client.save_tokens({'access_token': 'secret', 'token_type': 'Bearer'})
        self.assertFalse(client.disconnect()['revoked'])
        self.assertIsNone(client.tokens)


if __name__ == '__main__':
    unittest.main()
