import { Router } from 'express';
import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { SignJWT, jwtVerify } from 'jose';

const scryptAsync = promisify(scrypt);

// ---------- Senhas ----------
// Nunca guardamos a senha, só um HASH. O "salt" (aleatório por usuário) faz duas
// senhas iguais gerarem hashes diferentes. scrypt já vem no Node: nenhuma biblioteca extra.
// Formato salvo no banco: scrypt$<salt em hex>$<hash em hex>
export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt}$${hash.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [algo, salt, hashHex] = String(stored).split('$');
  if (algo !== 'scrypt' || !salt || !hashHex) return false;

  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scryptAsync(password, salt, expected.length);
  // timingSafeEqual compara em tempo constante (evita "timing attacks").
  return timingSafeEqual(actual, expected);
}

// ---------- JWT ----------
// O JWT tem 3 partes: header.payload.assinatura. Assinamos com HS256 usando JWT_SECRET.
// Quem tiver o MESMO segredo (a eventos-api) consegue verificar que o token é legítimo.
export const JWT_ISSUER = 'todo-api';

export function createAuth({ db, secret, expiresIn = '8h' }) {
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET precisa ter pelo menos 32 caracteres.');
  }
  const key = new TextEncoder().encode(secret);

  function signToken(user) {
    return new SignJWT({ username: user.username, name: user.name, role: user.role })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(user.id))
      .setIssuer(JWT_ISSUER)
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(key);
  }

  // Middleware: exige "Authorization: Bearer <token>" e preenche req.user.
  async function authenticate(req, res, next) {
    const [scheme, token] = (req.headers.authorization || '').split(' ');
    if (scheme !== 'Bearer' || !token) {
      return res.status(401).json({ error: 'Token ausente. Envie "Authorization: Bearer <token>".' });
    }

    try {
      // algorithms: aceita SÓ HS256 (impede alguém trocar o algoritmo do token).
      const { payload } = await jwtVerify(token, key, { issuer: JWT_ISSUER, algorithms: ['HS256'] });
      req.user = { id: Number(payload.sub), username: payload.username, name: payload.name, role: payload.role };
      next();
    } catch (err) {
      console.warn('Token rejeitado:', err.code ?? err.message);
      res.status(401).json({ error: 'Token inválido ou expirado.' });
    }
  }

  // Middleware: libera a rota se o perfil do usuário estiver na lista.
  function requireRole(...allowedRoles) {
    return (req, res, next) => {
      if (!allowedRoles.includes(req.user.role)) {
        return res.status(403).json({ error: `Acesso negado. Requer o perfil: ${allowedRoles.join(' ou ')}.` });
      }
      next();
    };
  }

  // Rotas: POST /auth/login
  const router = Router();
  router.post('/login', async (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
      return res.status(400).json({ error: '"username" e "password" são obrigatórios.' });
    }

    const { rows } = await db.query('SELECT * FROM users WHERE username = $1', [username.trim()]);
    const user = rows[0];

    // Mesma mensagem para "usuário não existe" e "senha errada":
    // assim ninguém descobre quais usernames existem.
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return res.status(401).json({ error: 'Usuário ou senha inválidos.' });
    }

    const token = await signToken(user);
    res.json({
      token,
      user: { id: user.id, username: user.username, name: user.name, role: user.role },
    });
  });

  return { router, authenticate, requireRole, signToken };
}
