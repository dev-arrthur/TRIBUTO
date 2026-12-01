import { ApiError } from '../api/validation.mjs';
import { shopCategory, shopItem } from './shop-catalog.mjs';

function payload(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ApiError(400, 'MAXHUB_SHOP_INPUT', 'Confira os dados da sua escolha.');
  }
  return input;
}

export function createMaxHubShopRouter(store) {
  return {
    async handleHttp({ req, res, route, user, send, readBody }) {
      if (route !== '/maxhub/shop' && !route.startsWith('/maxhub/shop/')) return false;
      try {
        if (route === '/maxhub/shop' && req.method === 'GET') return send(res, 200, await store.snapshot(user._id));
        if (route === '/maxhub/shop/purchase' && req.method === 'POST') {
          const input = payload(await readBody(req, 4096));
          const product = shopItem(input.itemId);
          return send(res, 200, await store.purchase(user._id, product.id));
        }
        if (route === '/maxhub/shop/equipment' && req.method === 'PUT') {
          const input = payload(await readBody(req, 4096));
          const category = shopCategory(input.category);
          const itemId = input.itemId === null ? null : shopItem(input.itemId).id;
          return send(res, 200, await store.equip(user._id, category, itemId));
        }
        throw new ApiError(404, 'MAXHUB_SHOP_NOT_FOUND', 'Esta opção da Loja Maximum está indisponível.');
      } catch (error) {
        if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT', 'ER_DUP_ENTRY'].includes(error?.code)) {
          throw new ApiError(409, 'MAXHUB_SHOP_CONFLICT', 'Seu inventário foi atualizado. Confira os itens e tente novamente.');
        }
        throw error;
      }
    },
  };
}
