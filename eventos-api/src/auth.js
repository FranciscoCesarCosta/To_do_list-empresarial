import { jwtVerify } from 'jose';

// Esta API NÃO faz login: quem emite o token é a todo-api.
// Aqui só VERIFICAMOS o token com o mesmo JWT_SECRET. Se a assinatura bater,
// sabemos que foi a todo-api que gerou, e confiamos no "role" que está dentro dele.
const JWT_ISSUER = 'todo-api';

export function createAuth({ secret }) {
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET precisa ter pelo menos 32 caracteres.');
  }
  const key = new TextEncoder().encode(secret);

  async function authenticate(req, res, next) {
    const [scheme, token] = (req.headers.authorization || '').split(' ');
    if (scheme !== 'Bearer' || !token) {
      return res.status(401).json({ error: 'Token ausente. Envie "Authorization: Bearer <token>".' });
    }

    try {
      const { payload } = await jwtVerify(token, key, { issuer: JWT_ISSUER, algorithms: ['HS256'] });
      req.user = { id: Number(payload.sub), username: payload.username, name: payload.name, role: payload.role };
      next();
    } catch (err) {
      console.warn('Token rejeitado:', err.code ?? err.message);
      res.status(401).json({ error: 'Token inválido ou expirado.' });
    }
  }

  function requireRole(...allowedRoles) {
    return (req, res, next) => {
      if (!allowedRoles.includes(req.user.role)) {
        return res.status(403).json({ error: `Acesso negado. Requer o perfil: ${allowedRoles.join(' ou ')}.` });
      }
      next();
    };
  }

  return { authenticate, requireRole };
}
