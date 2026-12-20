# Riviera ID Wallet · Fase 1.2 · Preparación del piloto

**Estado al 19 de diciembre de 2026. Código consolidado localmente y emisión deshabilitada.** Quedan pendientes las cuentas y credenciales de emisor, la infraestructura aislada y la aceptación física. No se han realizado pagos, altas, envíos a proveedores, migraciones remotas, despliegues, fusiones ni pushes.

| Documento | Uso |
|---|---|
| [Seguridad y problemas preexistentes](WALLET-SEGURIDAD-1.2.md) | Riesgos, responsables y condiciones que impiden la activación. |
| [Apple Wallet](WALLET-APPLE-1.2.md) | Cuenta, certificado, firma, APNs y prueba en iPhone. |
| [Google Wallet](WALLET-GOOGLE-1.2.md) | Emisor, Cloud, cuenta de servicio, imagen privada, aprobación y Android. |
| [Implementación de las fases 1 y 1.1](RIVIERA-ID-WALLET-FASE-1.md) | Arquitectura original, rutas, SQL, fotografía y pruebas históricas. |
| [Plantilla de configuración](../wallet.env.example) y [verificador sin red](../scripts/wallet-preflight.cjs) | Variables sin valores sensibles y revisión local previa a encender las banderas. |

## 1. Consolidación Git

La única rama local de desarrollo de Wallet es `feature/riviera-id-wallet`, en una copia de trabajo vinculada al mismo repositorio `retas-new-main`. Usar `git worktree list` para localizarla. Se mantuvo la historia del usuario sin rebase. `main` estaba en `2415391c`, igual a la referencia local de `origin/main`. No se consultó el remoto. El ancestro común es `2ecf6388`. Antes de consolidar había 12 commits exclusivos de main y uno exclusivo de la rama Wallet, `afd2bef9`, de Liga Flex.

- **Conservación.** El parche completo de 1.1 tiene SHA-256 `2f319810614ffed2eab37e25339047916b83b11a4a240ac6788f3e2dfff6705c`. Se aplicó a una copia limpia de `afd2bef9` y se compararon los 32 archivos, incluidos los no rastreados, contra ambas copias de trabajo. Coincidieron byte a byte. La comprobación inversa también pasó. El commit local `aa069ccc` conserva las dos fases completas. No volver a aplicar el parche encima.
- **Duplicación.** Hay un solo módulo, dos funciones HTTP distintas, una cola e integraciones únicas en Administración y ficha. No se encontró otro emisor de Riviera ID en la misma rama. La carpeta principal de main conserva su copia local sin confirmar, idéntica a 1.1 al inicio. No ejecutar un agregado masivo allí. La versión de desarrollo es la del worktree de Wallet. Resolver la copia pendiente solo con autorización del propietario.
- **Conflictos.** El parche de Wallet en sí pasó `git apply --check` sobre un export limpio de main. La simulación de tres vías con `git merge-tree --trivial-merge` mostró marcadores en seis archivos de Liga Flex, heredados de la divergencia previa. Son `FlexConvocatoriaWhatsAppPanel.test.tsx`, `FlexPublicConvocatoria.tsx`, `FlexPublicConvocatoria.test.tsx`, `FlexPublicJornada.tsx`, `flexConvocatoriaMessage.ts` y `flexConvocatoriaMessage.test.ts`. No se resolvieron ni fusionaron. Antes de cualquier integración volver a comparar las referencias y aislar los commits de Wallet de los de Liga.
- **Fase 1.2.** Añade preparación sin red, plantilla, pruebas de autorización y configuración y documentación. No modifica las reglas deportivas, Rewards, los estilos compartidos ni los contratos de emisión.

## 2. Laboratorio y entorno externo aislado

### Reproducción local sin efectos externos

Con Node 22 y dependencias instaladas, `npm run test:wallet` crea PostgreSQL efímero con PGlite y tablas mínimas, aplica y revierte 0183/0184 solo en memoria, usa perfiles y claves sintéticos, firma paquetes de prueba e intercepta los transportes. No necesita conectar un proyecto Supabase. Los certificados de ensayo no sirven en un iPhone. No ejecutar el trabajador real para estas pruebas.

Para la batería web, usar una copia aislada, una URL ficticia y una clave pública de prueba. No reusar variables de un proyecto enlazado. El build de CRA limpia su caché local.

```sh
export CI=true
export REACT_APP_SUPABASE_URL=https://placeholder.supabase.co
export REACT_APP_SUPABASE_ANON_KEY=placeholder-anon-key-for-ci
export REACT_APP_RIVIERA_WALLET=true
export WALLET_MODE=off
npm run test:wallet
npm run typecheck
npm run test:ci -- --maxWorkers=3
npm run build
npm run lint:sql
```

La bandera web encendida en este proceso permite compilar la vista de ensayo. Usar una sesión de terminal independiente y cerrarla al terminar. La plantilla conserva las banderas apagadas.

### Preparación externa pendiente de autorización

1. Aprovisionar o seleccionar un entorno dedicado, con dominio HTTPS de prueba y proyecto Supabase distinto de producción. Confirmar por una segunda persona la referencia de la consola, el nombre del proyecto, región, origen y emisor. No copiar bases, documentos, fotos, emails ni tokens productivos. Desactivar correo, webhooks, automatizaciones y efectos de terceros ajenos al ensayo.
2. Inspeccionar el historial de migraciones. Validar Auth, roles, RLS, `admin_users`, `riviera_official_player_identity`, `riviera_official_player_profile_link`, `riviera_jugadores`, `coach_student_account_links`, `check_rate_limit`, `riviera_ranking_posicion_sitio_oficial_global` y el bucket de avatares. Un entorno mínimo de PGlite no acredita estas dependencias. En una futura ventana autorizada, aplicar únicamente los cambios pendientes 0183 y 0184 en ese orden tras verificar compatibilidad. Ya existen versiones posteriores en otras ramas. No reproducir el volcado histórico ni ejecutar un envío global de migraciones.
3. Comprobar que anon y authenticated no pueden leer las tablas o ejecutar RPC privilegiadas. Verificar con PostgREST real las relaciones anidadas de pases y dispositivos. Aprobar un administrador maestro de laboratorio, un organizador sin rol y dos clubes de prueba.
4. Crear mediante el flujo deportivo del entorno perfiles ficticios A y B con ID oficial distinto. A debe tener foto autorizada, categoría, rama y una posición conocida. B sin foto ni posición. Añadir una ficha de A vinculada al segundo club y una de B sin vínculo. Probar el perfil oculto. Preparar un conjunto de clasificación sintético con dos posiciones comprobables. No simular los nuevos datos en el pase ni editar rankings productivos.
5. Servir la aplicación y sus funciones Node en el mismo origen. CRA por sí solo no ejecuta `/api/wallet`. Revisar el rewrite de PassKit y el informe CSP de `vercel.json`, que referencia el proyecto público conocido. No dar acceso de red al proyecto productivo. Revisar el archivo de entorno de producción de CRA, funciones, almacenamiento, métricas y logs antes de compilar. Asegurar que ninguna captura o token llega a analítica.

## 3. Variables y comprobación local

| Ámbito | Variables y formato |
|---|---|
| CRA público | `REACT_APP_SUPABASE_URL` y `REACT_APP_SUPABASE_ANON_KEY` del piloto. Solo clave publicable o anon. `REACT_APP_RIVIERA_WALLET=false` por defecto, cambio en compilación. |
| Servidor | `SUPABASE_URL` idéntica a la pública y `SUPABASE_SERVICE_ROLE_KEY` solo en el servidor. `WALLET_MODE=off` por defecto. `on` habilita la sesión web. `maintenance` conserva administración, revocación, trabajador y actualización Apple, bloquea nuevas autorizaciones y operaciones web del titular. |
| Servidor y programador | `WALLET_ORIGIN` HTTPS exacto sin ruta ni barra final. `WALLET_WORKER_SECRET` aleatorio y diferente de cualquier otra clave, al menos 32 caracteres. El programador recibe solo esos dos valores y opcionalmente `WALLET_WORKER_BATCHES` de 1 a 50, por defecto 1. |
| Secreto exclusivo del servidor | `WALLET_SECRET_BASE64` de 32 bytes aleatorios codificados en Base64 estándar. Generar ambos secretos independientemente en un gestor. Custodiar con respaldo y plan de rotación antes de emitir. |
| Apple | `APPLE_WALLET_TEAM_ID`, `APPLE_WALLET_PASS_TYPE`, `APPLE_WALLET_CERT_BASE64`, `APPLE_WALLET_KEY_BASE64`, `APPLE_WALLET_WWDR_BASE64` y `APPLE_WALLET_KEY_PASSWORD` si se cifra el PEM. Falta el activo autorizado `public/wallet/apple.svg`. |
| Google | `GOOGLE_WALLET_ISSUER_ID` numérico y `GOOGLE_WALLET_ACCOUNT_BASE64` con el JSON completo de una cuenta de servicio autorizada. |

Inyectar variables desde una sesión privada de validación sin logs de valores. La plantilla no se carga automáticamente. **No entregar el conjunto completo al proceso de compilación web**. Ejecutar antes de habilitar, sustituyendo el ejemplo de origen y la referencia ficticia por los verificados independientemente en las consolas.

```sh
node scripts/wallet-preflight.cjs both https://piloto.example.org tttttttttttttttttttt
```

Usar `apple` o `google` en lugar de `both` para una revisión individual. La salida 1 enumera faltantes. La salida 0 comprueba coherencia local, formato de claves y activos. La revisión rechaza el entorno Vercel de producción, dominios públicos conocidos, la referencia de producción conocida y mezcla de secretos con variables públicas. Para JWT antiguos inspecciona metadatos, sin autenticar la firma. En claves opacas solo puede revisar forma y prefijo. Para Apple valida el par, vigencia y el intermedio suministrado, sin acreditar raíz, revocación ni licencia del botón. No verifica permisos de Google o propiedad del dominio. Esta herramienta voluntaria no sustituye aislamiento de red ni controles de despliegue.

## 4. Pruebas de aceptación y recuperación

Una vez autorizadas las conexiones y superados los controles, habilitar exclusivamente el entorno piloto con `WALLET_MODE=on` y una compilación con `REACT_APP_RIVIERA_WALLET=true`. Confirmar que las cuentas normales no pueden administrar. Seguir las guías [iPhone](WALLET-APPLE-1.2.md) y [Android](WALLET-GOOGLE-1.2.md).

**Programador.** En el programador privado del piloto configurar `node scripts/wallet-worker.mjs` desde la raíz una vez por minuto, sin ejecuciones superpuestas. El worker llama por HTTPS a la operación protegida, trabaja en lotes de cuatro y devuelve cantidades. No poner el bearer en la URL. Con un lote por minuto, el máximo teórico es 120 trabajos por media hora antes de fallos, reintentos y latencia. Cada pase por proveedor cuenta como un trabajo. Medir duración real y confirmar límites del alojamiento. Alertar si el proceso sale con error, si hay cola vencida, si una baja no se procesa o si la consola indica «Requiere revisión». No hay programador registrado por esta entrega.

| Ensayo | Procedimiento y resultado exigido |
|---|---|
| Activación | En Administración → Cuentas → Riviera ID Digital, identificar a A, comprobar titularidad por vía independiente, autorizar y entregar el código en privado. Usarlo en su ficha. B y un segundo uso deben fallar. Verificar caducidad, reautorización y cierre de acceso en un navegador separado. |
| Emisión | Instalar en ambos teléfonos y comprobar foto, QR, logo, identidad y datos oficiales. Repetir en el mismo titular. Un registro de credencial y a lo sumo un pase por proveedor. B muestra el isotipo y omite posición. Verificar aislamiento con B y un organizador sin rol. |
| Foto | Cambiar el avatar con el flujo oficial y comprobar su versión. Esperar un ciclo automático sin pulsar Sincronizar para demostrar que el programador actúa. Verificar el mismo serial y objeto con la nueva foto. Repetir sin cambios y luego retirar la foto. Comprobar el isotipo y restauración. |
| Ranking | Mantener categoría y rama. Cambiar únicamente la posición del conjunto sintético por el proceso del entorno de pruebas. Comparar la RPC oficial, ficha y ambas aplicaciones tras sincronizar. Si deja de ser elegible, el dato debe desaparecer. |
| Categoría | Cambiar la categoría de A en el perfil de ensayo. Comprobar la nueva categoría y la posición que le corresponda en ese contexto. Si no hay posición, no conservar la anterior. |
| QR | En Administración → Verificar QR, pegar el resultado leído con un lector local autorizado. Debe coincidir con A. Alterado o revocado debe fallar. No usar lectores web externos. La verificación web actual acepta texto y no necesita permiso de cámara. |
| Reintentos | Probar con dobles de transporte. Comprobar esperas de 1, 2, 4, 8 y 16 minutos. El sexto fallo pausa el trabajo. Corregir la dependencia y usar Sincronizar una vez. Validar historial, siguiente ejecución y ausencia de un segundo pase. |
| Revocación | Usar Revocar con el teléfono en línea y repetir con un dispositivo sin conexión. Invalidar inmediatamente el QR en servidor. Comprobar después la baja Apple, el estado Google y la retirada de la imagen. Volver a conectar y registrar el retraso observado. |

**Recuperación.** Pausar nuevas altas mediante mantenimiento y mantener el trabajador y servicio Apple mientras haya bajas pendientes. Si se sospecha filtración, restringir el acceso afectado, revocar la credencial, reemplazar el secreto comprometido con un plan de continuidad y documentar el incidente. Ante caída del emisor o certificados vencidos, reparar primero la dependencia y reconciliar el mismo objeto. No borrar las tablas ni rotar a ciegas el secreto maestro. Un apagado total también corta actualizaciones. El procedimiento de retirada SQL se describe en el [informe original](RIVIERA-ID-WALLET-FASE-1.md).

Registrar por cada ensayo fecha, responsable, entorno, versión de sistema, identificador de caso ficticio, resultado, latencia y evidencia redactada. No guardar QR, enlaces de guardado, fotos reales, claves, tokens de dispositivo ni códigos en la bitácora.

## 5. Costos y responsabilidades

| Concepto | Tratamiento |
|---|---|
| Apple | La [membresía del programa](https://developer.apple.com/programs/enroll/) cuesta 99 USD anuales o equivalente regional, salvo exención aplicable. Si Riviera ya tiene una válida, no presupuestar otra por el mero hecho de emitir pases. |
| Google | La [guía de publicación](https://developers.google.com/wallet/generic/test-and-go-live/request-publishing-access) exige perfil empresarial y revisión. No se identificó una tarifa por pase en las guías de emisión consultadas. Confirmar condiciones de cuenta y Cloud antes de habilitar servicios. No presupuestar costo cero garantizado. |
| Infraestructura | Se necesitan HTTPS, ejecución Node, base de datos, almacenamiento, programador y custodia de claves. El coste incremental depende de los planes, cuotas y tráfico. Como referencia opcional, [Supabase Pro](https://supabase.com/pricing) parte de 25 USD al mes y [Vercel Pro](https://vercel.com/pricing) indica 20 USD al mes más consumo aplicable. Un proyecto aislado adicional puede generar cómputo extra. |
| Operación | Prever renovación, supervisión, pruebas físicas, soporte e impuestos. Un proveedor de pases intermediario no forma parte de la implementación. Ninguna compra ni alta externa realizada en esta fase. |

## 6. Evidencia local de 1.2

| Control | Resultado |
|---|---|
| Node 22.20.0, `npm run test:wallet` | 13 de 13. Incluye comprobación sin red y cadena sintética con controles negativos de UID, equipo y clave. |
| TypeScript, ESLint de archivos afectados y build de CRA | Aprobados. Permanecen avisos informativos de Browserslist. |
| Regresión web en rama Wallet | 483 suites y 3272 pruebas aprobadas. 14 suites y 121 pruebas omitidas. Un fallo de Liga. |
| Control limpio en `afd2bef9` | 482 suites y 3268 pruebas aprobadas. Mismo fallo de Liga, 14 suites y 121 pruebas omitidas. |
| Análisis SQL | Mismo resultado con y sin Wallet. 538 patrones del volcado histórico. Los archivos de salida coinciden byte por byte. |
| Vistas de React en Chrome aislado | Apple y Google con retrato y con isotipo en 320, 390, 430, 768 y 1080 px. Sin desbordamiento horizontal. Los 20 QR fueron decodificados con jsQR y validados con la clave efímera. |
| Dispositivos y componentes externos | Pendientes iPhone, Android, APNs, Google demo, roles de un Supabase de pruebas completo, enrutamiento HTTPS y programador real. |

Se generaron fuera del repositorio cuatro capturas web de ensayo con los componentes de la rama, el logo original y la [foto de ejemplo de NASA incluida por scikit-image](https://scikit-image.org/docs/0.20.x/api/skimage.data.html#skimage.data.astronaut). Los datos son ficticios. El diseño usa un fondo grafito y texto neutro. El color natural corresponde a la fotografía. Cada sistema operativo decide tipografía, dimensiones y disposición final. Las imágenes no son evidencia de instalación o aprobación.

## 7. Checklist de activación

- [x] Ingeniería verificó ambas copias y el parche y guardó 1 y 1.1 en un commit de la rama independiente.
- [x] Ingeniería comprobó controles locales, vista web, QR, pruebas y diferencia respecto de la base.
- [x] Valores de activación apagados por defecto y secretos ausentes de la plantilla.
- [ ] Dirección aprueba explícitamente los recursos, costos, conexiones externas y alcance del piloto.
- [ ] Operaciones confirma entornos independientes, referencias, padrón de administradores, permisos, RLS, almacenamiento y gestores de secretos.
- [ ] Responsable de privacidad aprueba uso y retirada de fotos, entrega de códigos, respuesta a pérdida y condiciones del emisor.
- [ ] Apple completa certificados, distintivo, firma, instalación y actualización APNs autorizada.
- [ ] Google completa emisor, cuenta de servicio, verificación de imágenes privadas, clase y objeto demo y ensayo Android.
- [ ] Operaciones acredita HTTPS, límites del proxy, programador, alertas, repetición sin duplicados, recuperación y bajas.
- [ ] QA firma las pruebas con teléfonos físicos y evidencia redactada. Resolver todo fallo en la matriz antes de avanzar.
- [ ] Antes de publicación, contar con aprobación de Google, decisión sobre conflictos de Liga y CI, auditoría del entorno final y autorización separada para integrar y desplegar.

**Decisión actual.** El laboratorio local es reproducible. No hay autorización ni evidencia para activar la emisión real.
