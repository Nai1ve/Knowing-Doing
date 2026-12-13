import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(
  path.dirname(decodeURIComponent(new URL(import.meta.url).pathname)),
  '../frontend/dist-zhixing',
)
const index = path.join(root, 'index.html')
if (!fs.existsSync(index)) throw new Error('请先在 frontend 构建 dist-zhixing')
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
}
http
  .createServer(async (req, res) => {
    try {
      const url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
      if (url === '/api/auth/session' && ['GET', 'POST'].includes(req.method)) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        return res.end(
          JSON.stringify({
            learnerId: 'offline-roadshow',
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
            auth: { required: false, authenticated: false, provider: null, profile: null },
          }),
        )
      }
      if (!url.startsWith('/zhixing/') || !['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(404)
        return res.end()
      }
      const file = path.resolve(root, '.' + url.slice('/zhixing'.length))
      if (file !== root && !file.startsWith(root + path.sep)) {
        res.writeHead(404)
        return res.end()
      }
      const target = (await fs.promises.stat(file).catch(() => null))?.isFile()
        ? file
        : path.extname(file)
          ? null
          : index
      if (!target) {
        res.writeHead(404)
        return res.end()
      }
      const content = await fs.promises.readFile(target)
      res.writeHead(200, { 'Content-Type': types[path.extname(target)] ?? 'application/octet-stream' })
      res.end(req.method === 'HEAD' ? undefined : content)
    } catch {
      res.writeHead(400)
      res.end()
    }
  })
  .listen(4173, '127.0.0.1', () => console.log('http://127.0.0.1:4173/zhixing/?demo=offline'))
