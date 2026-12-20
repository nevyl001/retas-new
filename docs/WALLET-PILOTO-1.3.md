# Riviera ID · Piloto controlado 1.3

**Preparación local. No hay pase instalado ni emisor validado.** Abrir la [guía interactiva](WALLET-PILOTO-1.3.html) en el navegador local. Sus 34 casillas son un registro manual por navegador. No introduzcas secretos. Las instrucciones de activación de esta página sustituyen a las globales de 1.2.

## Ruta más corta al primer teléfono

1. **Titular de Google.** En el panel de Riviera Open entra en API de Google Wallet. El Merchant ID alfanumérico de la portada no sirve como Issuer ID. Si la consola ofrece crear un pase, revisa el nombre comercial y las condiciones como representante. Si ya hay un emisor, confirma su ID numérico y Demo Mode. Evita crear otro sin comprobar el existente. La captura solo acredita acceso a la consola y un perfil empresarial incompleto. Si pide completarlo, usa datos empresariales verificados y detente ante un cobro.
2. **Administrador de Cloud.** Selecciona un proyecto de pruebas, habilita Google Wallet API y crea una cuenta de servicio si la organización lo permite. En Usuarios del emisor asigna Developer a su correo y añade el teléfono de prueba mediante la cuenta Google del probador. Custodia el JSON completo codificado en Base64 en el gestor privado del servidor. No enviarlo por chat. [Autorización REST](https://developers.google.com/wallet/generic/getting-started/auth/rest).
3. **Repositorio.** La primera emisión crea o reutiliza la clase del emisor y el objeto de la credencial. Revisar previamente que la clase corresponde al piloto, con un titular y varios dispositivos. Seguir [Google paso a paso](WALLET-GOOGLE-1.2.md). Ensayar primero con el isotipo. El perfil empresarial y el perfil de pagos se revisan antes de solicitar [publicación](https://developers.google.com/wallet/generic/test-and-go-live/request-publishing-access). No enviar solicitud todavía.
4. **Titular de Apple.** Verifica la membresía del equipo y doble factor. Registra un Pass Type ID exclusivo de piloto. Crea el CSR localmente, descarga el certificado, verifica que su clave privada está en el llavero y obtén el intermedio correspondiente, normalmente WWDR G4. Revisa y descarga el distintivo oficial en español. Solo el titular puede aceptar la licencia. [Procedimiento de Apple](https://developer.apple.com/help/account/capabilities/create-wallet-identifiers-and-certificates/).
5. **Operaciones.** Guarda los PEM codificados y la contraseña del PEM cifrado en el gestor. Incorpora el activo autorizado en public/wallet/apple.svg. Verifica con el comprobador local el equipo, UID, cadena y par de claves. El repositorio prepara firma, miniaturas, QR y rutas de actualización. Comprueba en Safari la descarga, la instalación y el registro del iPhone. [Apple paso a paso, variables y rutas](WALLET-APPLE-1.2.md). Las actualizaciones de pases utilizan [APNs de producción](https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes) incluso durante el piloto. No enviar sin autorización separada.

### Decisión de fotografía

La [política de uso, Images on Passes Policy](https://payments.developers.google.com/terms/aup) permite imágenes del titular con condiciones de contenido y sin convertir el pase en identificación gubernamental o verificación oficial. [Secure Private Images](https://developers.google.com/wallet/generic/use-cases/secure-private-images) incluye la membresía y admite la imagen privada de un único objeto en ImageModuleData. La [FAQ](https://developers.google.com/wallet/generic/resources/faq) conserva una prohibición general y menciona el peligro del JWT. La ruta técnica de esta integración mantiene la foto fuera del JWT y de las URLs públicas del pase. Es viable para ensayos con imágenes permitidas según la guía específica. No implica aprobación para jugadores reales. No se consultó al proveedor en nombre de Riviera Open.

El piloto de Google empieza con el isotipo tanto en la vista como en el objeto. El adaptador omite la descarga de la foto en su sincronización. La ficha web autenticada sigue recibiendo la foto para la vista de Apple. Solo tras autorización de material de ensayo y validación de cuenta, habilitar WALLET_PILOT_GOOGLE_PHOTOS=true y sincronizar. Confirmar la admisión del caso con el emisor antes de usar datos reales. Ante dudas volver al isotipo, sincronizar y comprobar retirada del retrato. No hay publicación alternativa de fotos ni garantía de borrado en el proveedor.

## Laboratorio y controles para la instancia externa

El laboratorio se ejecuta desde la raíz de la rama con Node 22 y dependencias instaladas. Usa PGlite en memoria, transportes simulados, perfiles sintéticos, claves efímeras y certificado de laboratorio. No utiliza un proyecto remoto ni permite instalar un pase aceptado por el sistema operativo.

```sh
npm run test:wallet
node scripts/wallet-sql-review.mjs
```

**Antes de cualquier conexión externa** preparar dominio HTTPS de ensayo, funciones Node en el mismo origen, base separada, Auth, bucket y esquema compatibles. Confirmar los requisitos de [infraestructura, variables y recuperación](RIVIERA-ID-WALLET-FASE-1.2.md). No copiar datos productivos. No aplicar automáticamente 0183/0184 ni otros cambios de esquema. Las pruebas locales de esas migraciones son efímeras. Quedan pendientes la revisión del proyecto de ensayo y la autorización de cualquier operación remota.

Usar la [plantilla](../wallet.env.example). Mantener REACT_APP_RIVIERA_WALLET=false siempre. Confirmar que ambas URLs de Supabase apuntan a la referencia aislada y que la clave de servicio pertenece a ella. Ningún secreto o lista de participantes debe tener prefijo REACT_APP_. Inyectar solo en la sesión privada de validación. Ejemplo ficticio para un administrador y dos jugadores sintéticos A y B con identidades canónicas distintas. Incluir únicamente A.

```ini
REACT_APP_RIVIERA_WALLET=false
REACT_APP_RIVIERA_WALLET_PILOT=false
WALLET_MODE=off
WALLET_PILOT_PROJECT_REF=tttttttttttttttttttt
WALLET_PILOT_IDS=RIV-12345678
WALLET_PILOT_GOOGLE_PHOTOS=false
```

Sustituir los identificadores ficticios por los del entorno aislado. Ejecutar con banderas apagadas y variables del proveedor elegido ya inyectadas.

```sh
node scripts/wallet-preflight.cjs google https://piloto.example.org tttttttttttttttttttt
```

Para Apple sustituir google por apple. El comprobador no acredita la propiedad de claves opacas, permisos efectivos o acceso remoto. Tras aprobar la revisión y autorizar el entorno, compilar únicamente la web de ensayo con REACT_APP_RIVIERA_WALLET_PILOT=true y establecer WALLET_MODE=pilot en el servidor. **No usar on.** El piloto rechaza el proyecto productivo conocido, VERCEL_ENV de producción, URLs cruzadas y la bandera global activa. Verificar manualmente dominios y referencias adicionales.

- La lista privada separada por comas es un límite superior. Vacía, con comodines o entradas inválidas no admite a nadie. El administrador maestro controla la entrada efectiva con Identificar titular y Autorizar activación o recuperación en Cuentas. Entregar el código de diez minutos personalmente a A. B debe quedar excluido aunque conozca la dirección.
- Abrir directamente la ficha de A con el sufijo #wallet-pilot y recargar. Ejemplo `/ranking/jugador/RIV-12345678#wallet-pilot`. El fragmento solo muestra la interfaz. La autorización depende del servidor, del ID exacto, del código y de la sesión. La lista no se entrega al cliente. No exponer el entorno a usuarios ajenos aunque la ruta sea conocida.
- Verificar la titularidad por un canal independiente. Leer el QR con lector autorizado y validar el texto desde Administración. Una captura copiada no demuestra la identidad de la persona. La credencial deportiva no habilita pagos ni canjes.
- Configurar en un programador privado autorizado una ejecución de `node scripts/wallet-worker.mjs` por minuto sin solapamiento. Solo requiere WALLET_ORIGIN, WALLET_WORKER_SECRET y opcionalmente WALLET_WORKER_BATCHES. Cada revisión programa la siguiente a unos 30 minutos. Probar cambios de foto, categoría y posición con datos sintéticos separados. Revisar historial, serial u objeto estable, rechazo del QR alterado, recuperación de fallo, desconexión, reconexión y revocación para cada equipo. Registrar versión, tiempos y resultado sin secretos.
- **Baja y rollback.** Usar Revocar antes de quitar a A de la lista. Retirar de la lista bloquea validación y hace que el siguiente ciclo trate el pase como inactivo, pero no destruye la sesión ni equivale a revocación permanente. Reincorporarlo sin revocar puede reactivar el pase. Si hay incidentes, pasar a maintenance conservando la referencia, lista y secretos. Completar bajas con el trabajador y servicio Apple activos. Tras seis fallos corregir la dependencia y usar Sincronizar una vez. Tras verificar las bajas, apagar ambas banderas de interfaz y restaurar WALLET_MODE=off. Mantener el historial y las claves custodiadas. No eliminar tablas. Si se vuelve al código 3edbf775 dejar los modos apagados porque esa versión no conoce el piloto.

## Diagnóstico SQL y bloqueos

El [inventario de 538 entradas](WALLET-SQL-1.3.tsv) se obtuvo con el patrón del analizador del repositorio y se cruzó por nombre de objeto y referencias textuales en funciones. No es un análisis transitivo ni prueba de acceso efectivo. Las entradas cuentan hallazgos, no objetos únicos.

| Regla | Directos | Con referencias | Sin coincidencia directa |
|---|---:|---:|---:|
| SEC-003 permisos anon | 7 | 59 | 171 |
| SEC-004 rutas de funciones | 2 | 136 | 163 |

- **Seguridad crítica antes de conectar una base.** El volcado concede ALL a anon en admin_users, coach_student_account_links, riviera_official_player_identity, riviera_official_player_profile_link y _edge_rate_limits. Afectan privilegios administrativos, titularidad, autorización de avatar y límites. Hay RLS declarada. [PostgreSQL](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) excluye TRUNCATE y REFERENCES de RLS. Una concesión no prueba que el navegador tenga una ruta para ejercerla. No aceptar permisos estructurales innecesarios en roles cliente. Fuera de las 538 alertas, riviera_jugadores incluye permisos TRUNCATE y TRIGGER en listas mixtas que el patrón del analizador omite. Revisar también políticas de lectura de foto, visibilidad y escritura de organizadores y Storage.
- Las otras dos concesiones directas son is_master_admin y riviera_ranking_posicion_sitio_oficial_global. La primera compara el usuario autenticado con el padrón. La segunda se usa para posición pública. Validar el alcance de ambos resultados y RPC que vinculan alumnos, resuelven identidad o devuelven fotos. Revisar permisos predeterminados de postgres para tablas, funciones y secuencias, incluidos entre los 171 sin coincidencia directa.
- Las 301 alertas SEC-004 contienen ruta declarada con identificador entre comillas que la expresión original no detecta. Las dos directas son is_master_admin y check_rate_limit. Ambas usan public. Comprobar CREATE en los esquemas y resolución segura antes de considerarlas inocuas. Las tablas Wallet son posteriores al volcado. Las pruebas locales confirman RLS y ausencia de permisos amplios de cliente en las cuatro tablas y siete RPC de Wallet.
- Usar [revisión del catálogo](../scripts/wallet-catalog-review.sql) únicamente con acceso autorizado al ensayo. Es una transacción de lectura que termina en rollback. Revisar filas ausentes, RLS, BYPASSRLS, privilegios estructurales, escritura, políticas y ejecución efectiva. No avanzar con accesos no justificados. El script se ejecutó solo sobre PGlite.
- **Emisión.** Faltan la instancia externa aislada, autorizaciones, credenciales, distintivo Apple, verificación HTTPS, trabajador y teléfonos. **Publicación.** Perfil empresarial incompleto según captura, aprobación de Google, aceptación física y revisión de privacidad pendientes. **Históricos independientes.** El fallo de Liga y los disparadores e inconsistencias de Rewards siguen separados. Ver [antecedentes](WALLET-SEGURIDAD-1.2.md). **Opcionales.** Poster Generic, automatización de alertas y ampliaciones de infraestructura.
- **Git.** Base 3edbf775. La simulación frente a main 2415391c conserva seis conflictos en FlexConvocatoriaWhatsAppPanel.test, FlexPublicConvocatoria y su prueba, FlexPublicJornada, flexConvocatoriaMessage y su prueba. Se refieren a convocatoria y mensajes de Liga, sin coincidencias directas con los archivos de Wallet. No integrar sin resolverlos por separado y con autorización.
- **Pruebas locales.** 15 pruebas de servidor, TypeScript, ESLint de los archivos afectados y build de piloto aprobados. CI web registró 3272 aprobadas, 121 omitidas y un fallo anterior en Duelo2v2Nuevo.convocatoria.test.tsx por el nombre de la convocatoria de Liga. SQL continúa con 538 alertas. No hay pruebas nativas realizadas.
- **Costos.** [Apple Developer](https://developer.apple.com/programs/enroll/) cuesta 99 USD al año o equivalente local si se requiere una nueva membresía sin exención. No se identificó tarifa por pase en las guías de Google. Revisar los límites de infraestructura y costos de proyectos adicionales antes de aceptar cambios. No contratar recursos por defecto. Priorizar una sola persona ficticia en demo y exigir evidencia de baja, sincronización y recuperación antes de ampliar.
