import fs from 'node:fs';
import path from 'node:path';
const base = path.resolve('C:/Users/hmish.H/bit-unified-portal');
const s = fs.readFileSync(path.join(base,'src/server.js'),'utf8');
const routes = [...s.matchAll(/pathname === '([^']+)'/g)].map(m=>m[1]);
const uniq = [...new Set(routes)].sort();
const publicRoutes = uniq.filter(p => p==='/api/health'||p==='/api/ready'||p==='/api/live'||p==='/api/metrics'||p==='/api/auth/login'||p==='/api/ai/chat'||p.startsWith('/api/public/')||p==='/api/placements/drives'||p==='/api/auth/password-reset/request'||p==='/api/auth/password-reset/confirm');
const protectedRoutes = uniq.filter(p => p.startsWith('/api/') && !publicRoutes.includes(p));
console.log(JSON.stringify({total:uniq.length, public:publicRoutes.length, protected:protectedRoutes.length, protectedRoutes}, null, 2));
