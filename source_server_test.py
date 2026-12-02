import unittest
import source_server as s

class SourceTests(unittest.TestCase):
    def test_captcha_config_is_not_a_captcha_challenge(self):
        response = {'body': '<script>config={yandexCaptcha:"public-key"}</script>', 'status': 200, 'url': 'https://magnit.ru/', 'checkedAt': 'test'}
        self.assertNotIn('CAPTCHA', s.public_result(response)['message'])

    def test_real_challenge_and_vpn_response_are_distinct(self):
        response = {'body': '<div id="captcha_root">Разверните картинку горизонтально</div>', 'status': 403, 'url': 'https://5ka.ru/', 'checkedAt': 'test'}
        self.assertIn('CAPTCHA', s.public_result(response)['message'])
        response['body'] = 'Проверьте настройки интернета и VPN'
        self.assertIn('VPN', s.public_result(response)['message'])

    def test_nuxt_reference_table_decodes_prices(self):
        data = [['ShallowReactive', 1], {'goods': 2}, [3], {'title': 4, 'price': 5}, 'Продукт', 99.99]
        self.assertEqual(s.decode_nuxt(data)['goods'][0]['price'], 99.99)

    def test_external_product_urls_are_replaced(self):
        products, contexts = s.extract_products('<script type="application/ld+json">{"name":"Продукт","offers":{"price":"100.50"},"url":"https://other.invalid/"}</script>', 'https://5ka.ru/')
        self.assertEqual(products[0]['url'], 'https://5ka.ru/')
        self.assertEqual(products[0]['price'], 100.5)

if __name__ == '__main__':
    unittest.main()
