export async function onRequestPost({ request, env }) {
  const json = (status, error) => Response.json({ error }, { status });
  const key = env.GROQ_API_KEY;
  if (!key) return json(500, 'أضف GROQ_API_KEY في Cloudflare ثم أعد النشر');
  const type = request.headers.get('Content-Type') || '';
  if (type.startsWith('audio/')) {
    try {
      const form = new FormData();
      form.append('file', new Blob([await request.arrayBuffer()], { type }), type.includes('mp4') ? 'voice.mp4' : type.includes('ogg') ? 'voice.ogg' : 'voice.webm');
      form.append('model', 'whisper-large-v3-turbo');
      const t = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
      if (!t.ok) return json(t.status, 'ما قدرت أحول الصوت لكتابة');
      return Response.json({ text: (await t.json()).text });
    } catch {
      return json(500, 'ما قدرت أحول الصوت لكتابة');
    }
  }
  const { messages } = (await request.json().catch(() => null)) || {};
  const history = [];
  let size = 0;
  for (const m of (Array.isArray(messages) ? [...messages].reverse() : [])) {
    if (!['user', 'assistant'].includes(m?.role) || typeof m.content !== 'string') continue;
    size += m.content.length;
    if (size > 10000 && history.length) break;
    history.unshift({ role: m.role, content: m.content });
  }
  if (!history.length) return json(400, 'اكتب سؤالك أول');
  const asked = messages.at(-1);
  const images = (Array.isArray(asked?.images) ? asked.images : []).filter(u => typeof u === 'string' && u.startsWith('data:image/')).slice(0, 3);
  if (images.length) {
    const last = history.at(-1);
    last.content = [{ type: 'text', text: last.content || 'وش في الصورة؟' }, ...images.map(url => ({ type: 'image_url', image_url: { url } }))];
  }
  const models = images.length ? ['qwen/qwen3.8-27b'] : ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
  try {
    let r;
    for (const model of models) {
    r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: request.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        ...(images.length && { reasoning_format: 'hidden' }),
        stream: true,
        max_completion_tokens: 4000,
        messages: [{ role: 'system', content: 'أنت مبرمج خبير في كل لغات البرمجة. اكتب كوداً كاملاً يعمل داخل ``` مع اسم اللغة، واشرح باختصار بلغة المستخدم. للمواقع اكتب ملف HTML واحداً فيه CSS وJavaScript.' }, ...history]
      })
    });
    if (r.status !== 429) break;
    }
    if (!r.ok) {
      const error = { 401: 'مفتاح Groq غير صحيح', 413: 'الطلب كبير على الحد المجاني، اختصره', 429: 'وصلت حد الاستخدام المجاني، جرّب بعد شوي' }[r.status] || 'فشل الطلب';
      return json(r.status, error);
    }
    const dec = new TextDecoder(), enc = new TextEncoder();
    let buf = '';
    const text = new TransformStream({
      transform(chunk, out) {
        const lines = (buf + dec.decode(chunk, { stream: true })).split('\n');
        buf = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
          const c = JSON.parse(line.slice(6)).choices?.[0];
          if (c?.delta?.content) out.enqueue(enc.encode(c.delta.content));
          if (c?.finish_reason === 'length') out.enqueue(enc.encode('\u0000'));
        }
      }
    });
    return new Response(r.body.pipeThrough(text), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' } });
  } catch {
    return json(500, 'تعذر الاتصال، حاول مرة ثانية');
  }
}
