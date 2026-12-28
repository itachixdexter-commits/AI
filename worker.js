import { onRequestPost } from './functions/api/chat.js';

export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/chat' && request.method === 'POST')
      return onRequestPost({ request, env });
    return new Response('Not found', { status: 404 });
  }
};
