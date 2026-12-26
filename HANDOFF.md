# Cursor · WhatsApp por escalón

Trabaja en la rama `codex/club-day` del worktree indicado abajo. Base `6e8823eb`. La cabecera solo muestra WhatsApp del club y cada escalón tiene un campo propio. El último commit se identifica con `git rev-parse HEAD`.

## Archivos y comportamiento

- `supabase/migrations/0222_club_promo_links.sql` añade la URL por ID de escalón y la RPC `club_promo_links` para service_role. Se probó dos veces en la misma base local. El usuario la aplicó. Se verificaron columna y permisos de la RPC en remoto. La versión 0222 no figura en el historial.
- `api/_wallet/inbox.js` y `src/lib/redeemWhatsapp.js` validan y normalizan. Un campo omitido conserva el destino y null lo borra.
- `src/components/wallet/ClubPromotions.tsx` y `clubInbox.css` contienen el editor y los enlaces de Riviera Card. El enlace del escalón tiene prioridad sobre WhatsApp del club. El canal de invitaciones personalizadas queda separado. Los grupos, enlaces de mensaje y enlaces con text conservan su destino. El canje real sigue requiriendo confirmación en sede.
- Pruebas en `api/_wallet/inbox.test.js` y `src/components/wallet/{ClubInbox,ClubPromotions,PlayerWallet}.test.tsx`.
- Se mantiene 0221 sin límites semanales y la bandeja de 10 mensajes visibles en 30 días. Sin cambios a funciones Vercel, migraciones anteriores, Rewards, ranking, Coaching o descuento BLACK.

## Retomar localmente

```sh
cd /Users/nevyldev/Documents/Programacion/retas-new-main/.worktrees/club-day
git status -sb
git rev-parse HEAD
git diff --name-status 6e8823eb HEAD
export NODE_PATH=/Users/nevyldev/.codex/visualizations/2026/12/18/01a28a28-1f60-7570-bb7f-bd95a982d116/Memberships/283/29/291/mobile/release/msg/deps/node_modules
CI=true npm run typecheck
npx eslint --max-warnings 0 $(git diff --name-only 6e8823eb HEAD | grep -E '\.(js|tsx?)$')
npm run test:wallet
CI=true npm test -- --watchAll=false --runInBand src/components/wallet
CI=true npm test -- --watchAll=false --maxWorkers=3
CI=true REACT_APP_RIVIERA_RESTRICTED=true REACT_APP_RIVIERA_WALLET=true REACT_APP_RIVIERA_MEMBERSHIPS=true REACT_APP_SUPABASE_URL=https://example.supabase.co REACT_APP_SUPABASE_ANON_KEY=fixture npm run build
```

NODE_PATH reutiliza dependencias locales de este Mac. En un checkout nuevo instala con npm ci. El build usa valores simulados para validación local.

## Pendiente de autorización

No repetir el SQL. Antes de registrar 0222, comparar la función remota con la migración local. Solo con autorización explícita ejecutar desde este worktree lo siguiente.

```sh
supabase link --project-ref giswxhmjgjepoobdoljb
supabase migration list --linked
supabase db query --linked "select pg_get_functiondef('public.club_promo_links(uuid,text,jsonb)'::regprocedure)"
# Solo si coincide y todavía falta el registro
supabase migration repair 0222 --status applied --linked
supabase db query --linked "select rolname, has_function_privilege(rolname,'public.club_promo_links(uuid,text,jsonb)','execute') from pg_roles where rolname in ('anon','authenticated','service_role')"
```

Solo service_role debe tener permiso de las tres cuentas. La publicación requiere autorización independiente. Antes de integrar, actualizar origin/main y repetir las pruebas si cambió. Tras desplegar, guardar dos destinos distintos, recargar, abrir ambos desde una tarjeta con beneficios desbloqueados y comprobar el respaldo al borrar uno. Verificar un grupo y un mensaje con text en un dispositivo físico. No enviar mensajes de prueba a jugadores.

## Resultado local

Typecheck, ESLint con cero advertencias, test:wallet (68), Jest de Wallet (117), Jest completo (3462 aprobadas y 121 omitidas) y build correctos. Chromium y WebKit con datos simulados a 390 × 844, tema base y personalizado, sin desbordamiento horizontal. Se verificó el href exacto sin abrir WhatsApp ni enviar mensajes.
