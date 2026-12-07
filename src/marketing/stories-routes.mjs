import { ApiError } from '../api/validation.mjs';
import { canPerform } from '../platform/policy.mjs';
import { STORY_MAX_BODY_BYTES } from './stories-store.mjs';

const BASE = '/marketing/stories';
const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const ITEM = new RegExp('^/' + '(' + ID + ')' + '(?:/(image|status))?$','i');

export function sendStoryImage(res, image, head = false) {
  res.writeHead(200, {
    'content-type': image.mimeType,
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
    'content-disposition': 'inline',
    'cross-origin-resource-policy': 'same-origin',
    'content-security-policy': "default-src 'none'; sandbox",
  });
  res.end(head ? undefined : image.bytes);
}

export function createMarketingStoriesRouter(stories) {
  return {
    async handleHttp({ req,res,route,user,send,readBody }) {
      if (!canPerform(user,'marketing','marketingStoryRead')) {
        throw new ApiError(403,'STORY_FORBIDDEN','Sem acesso aos stories de Marketing.');
      }
      const path=route.slice(BASE.length);
      const match=ITEM.exec(path);
      if (req.method==='GET' && !path) return send(res,200,{ items:await stories.listStaff() });
      if (match && match[2]==='image' && ['GET','HEAD'].includes(req.method)) {
        const image=await stories.image(match[1]);
        if (!image) throw new ApiError(404,'STORY_IMAGE_NOT_FOUND','Imagem não encontrada.');
        return sendStoryImage(res,image,req.method==='HEAD');
      }
      if (!canPerform(user,'marketing','marketingStoryManage')) {
        throw new ApiError(403,'STORY_FORBIDDEN','Sem permissão para publicar stories.');
      }
      if (req.method==='POST' && !path) {
        return send(res,201,await stories.save(null,await readBody(req,STORY_MAX_BODY_BYTES),user._id));
      }
      if (match && req.method==='PUT' && !match[2]) {
        return send(res,200,await stories.save(match[1],await readBody(req,STORY_MAX_BODY_BYTES),user._id));
      }
      if (match && req.method==='PATCH' && match[2]==='status') {
        const input=await readBody(req);
        return send(res,200,await stories.updateStatus(match[1],input.status,user._id));
      }
      throw new ApiError(404,'STORY_NOT_FOUND','Story não encontrado.');
    },
  };
}
