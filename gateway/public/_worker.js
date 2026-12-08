// Routes both public addresses to the same library. No data is copied here.
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (!path.startsWith('/api/') && !/^\/media\/[a-f0-9]{64}$/.test(path)) {
      return new Response('加工设计制单 · 共享资料连接', {status: 404});
    }
    return env.BACKEND.fetch(request);
  }
};
