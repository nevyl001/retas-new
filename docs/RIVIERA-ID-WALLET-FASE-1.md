# Riviera ID Digital · Informe de fases 1 y 1.1

19 de diciembre de 2026 · `retas-new-main` · Rama local `feature/riviera-id-wallet` · Base inicial `fa7674ac` · Revalidación de 1.1 en `afd2bef9`

> Para el estado actual, requisitos de publicación y pruebas, consultar [Fase 1.2](RIVIERA-ID-WALLET-FASE-1.2.md). Este informe conserva el historial de 1 y 1.1.

## Estado ejecutivo

**Implementación local, con activación deshabilitada.** Se puede probar el flujo web y el servidor de forma aislada. La entrega real de pases requiere configurar las cuentas de los emisores, habilitar una base de pruebas compatible, conectar el programador y validar teléfonos físicos. No se han emitido pases reales, contratado servicios, aplicado SQL en producción, publicado cambios ni iniciado la fase 2.

| Parte | Resultado |
|---|---|
| Web y administración | Componentes integrados en ficha pública y Administración → Cuentas. La información privada de la credencial requiere acceso verificado. |
| Identidad y seguridad | SQL y API para autorización del titular, código de un solo uso, sesión independiente, control de roles, verificación del QR, auditoría y revocación. |
| Apple | Generación y firma de paquetes, servicio PassKit y envío APNs implementados. Empaquetado de laboratorio probado. Faltan activos autorizados, certificados, prueba de instalación, registro real y actualización. |
| Google | Adaptador REST, clase y objeto genéricos, JWT, enlace de guardado, actualización y baja. Firma local comprobada y transporte simulado en pruebas. Falta emisor real, cuenta de servicio, ensayo en modo demo y aprobación. |
| Sincronización | Cola en PostgreSQL, procesamiento por lotes y ejecutor disponibles. El programador externo está sin configurar. La periodicidad depende de su capacidad. |
| Fuera de alcance | No hay cambios en Rewards, puntos deportivos, inscripciones, resultados, pagos o automatizaciones de marketing. No se implementaron los módulos 2 a 8. |

## Cómo se usa

1. Un administrador maestro entra a **Cuentas → Riviera ID Digital**, introduce el Riviera ID y pulsa **Identificar titular**. El backend consulta el perfil canónico activo y devuelve el nombre para revisión.
2. El administrador verifica a la persona mediante un procedimiento presencial aprobado. Conocer su ID o correo es insuficiente. Si hay dudas, perfiles ambiguos, menores sin un proceso autorizado o una cuenta compartida, detener la operación y escalarla. La confirmación del administrador es una declaración humana auditada. El sistema no valida documentos de identidad automáticamente.
3. Tras confirmar, entregar al titular el código privado de 10 minutos, en persona y sin registrarlo en mensajes, tickets o capturas. Ocultarlo en el panel. Una nueva autorización reemplaza el código y cierra el acceso web anterior. Se mantiene la misma credencial activa y las referencias de los proveedores.
4. En la ficha pública del jugador, abrir **Riviera ID Digital** e ingresar el código. El navegador conserva una sesión Wallet de ocho horas. No se crea una cuenta adicional. En un dispositivo compartido debe usarse **Cerrar acceso** antes de salir. Cerrar el desplegable o salir de la cuenta de organizador no equivale a cerrar esta sesión independiente.
5. El titular puede alternar entre Apple Wallet y Google Wallet para ver fotografía o isotipo, nombre, ID, categoría, estado de la credencial, rama, nivel y posición cuando existen, QR y enlace a la ficha. Puede volver a obtener el pase desde el botón oficial correspondiente. El orden de los proveedores considera el dispositivo. La ausencia de configuración deshabilita la emisión del proveedor y oculta su botón.
6. En administración se pueden filtrar credenciales, revisar fechas y errores por proveedor, consultar las últimas 50 operaciones de cada credencial, solicitar sincronización o revocarla. **Verificar QR** acepta el texto leído por un lector externo. Solo devuelve nombre e ID si el registro sigue vigente. No accede a la cámara ni registra asistencias o canjes.

**Decisiones del piloto.** Una credencial oficial de Riviera Open por identidad global, con acceso inicial y recuperación asistidos por el maestro. Es una medida para admitir jugadores sin cuenta personal de Supabase y evitar confiar en el ID público. Los organizadores ordinarios y los patrocinadores carecen de permiso de emisión. El estado activo se refiere al perfil deportivo, sin inferir membresías pagadas. Para un teléfono perdido, sospecha de copia o cambio de titular, revocar primero y autorizar una nueva emisión tras verificar la identidad. La recuperación ordinaria conserva el QR de los pases ya entregados.

## Arquitectura y fuentes reales

El cliente React accede al servidor Node del mismo origen. Las operaciones administrativas envían la sesión Supabase existente. El servidor verifica el usuario mediante Auth y su pertenencia a `admin_users`. Las operaciones administrativas de escritura vuelven a validar el rol en SQL. La lectura del titular usa una cookie `__Host-` con Secure, HttpOnly y SameSite Strict. Se validan método, origen, formato y límites mediante la RPC existente `check_rate_limit`. Las respuestas privadas llevan `no-store`. La sesión y el código se generan con 24 bytes aleatorios y solo se persiste su resumen SHA-256.

El perfil enlaza `riviera_official_player_identity.official_player_key`, `canonical_riviera_jugador_id`, `riviera_id` y `riviera_jugadores.id`. Se comprueba que continúan coincidiendo con la asociación verificada y que el perfil está activo. Si desaparece el vínculo, falla la lectura. Nunca se invoca `ensure_riviera_identity`. El UUID de la credencial identifica la emisión técnica y sirve de serial Apple y sufijo de objeto Google. El único identificador deportivo visible sigue siendo el Riviera ID existente.

El puesto se obtiene de `riviera_ranking_posicion_sitio_oficial_global` para el perfil canónico, categoría y rama. Se omite si faltan contexto, publicación, elegibilidad o posición. El enlace usa la ruta existente `/ranking/jugador/{Riviera ID}` en el dominio configurado. No se copian saldos ni historiales. Se difirieron la fecha por diferencias entre alta local y debut, estadísticas por falta de una selección aprobada y próximos eventos por la necesidad de conciliar varios calendarios.

### Inventario de implementación

| Archivos nuevos | Función |
|---|---|
| `src/components/wallet/PlayerWallet.tsx`, `WalletPreview.tsx`, `AdminWallet.tsx`, `client.ts`, `wallet.css` | Ficha y administración cargadas de forma diferida, cliente HTTP, estados y CSS limitado al módulo. |
| `public/wallet/google.svg` | Botón oficial en español de Google sin modificaciones. [Recursos oficiales](https://developers.google.com/wallet/generic/resources/brand-guidelines). |
| `api/wallet.js`, `api/wallet-pass.js` | API web, trabajador protegido y servicio Apple. |
| `api/_wallet/core.js`, `photo.js`, `http.js`, `service.js`, `apple.js`, `google.js` | Proyección de datos, criptografía, controles de acceso, coordinación y adaptadores independientes. |
| `scripts/wallet-worker.mjs`, `wallet.env.example` | Ejecutor opcional de lotes y plantilla de configuración vacía. |
| `supabase/migrations/0183_riviera_id_wallet.sql`, `supabase/rollback-0183-riviera-id-wallet.sql` | Estructuras aditivas y retirada protegida. |
| `supabase/migrations/0184_wallet_player_photo.sql`, `supabase/rollback-0184-wallet-player-photo.sql` | Lectura protegida de foto y nivel y reversión independiente. |
| `api/_wallet/database.test.js`, `photo.test.js`, `http.test.js`, `providers.test.js`, `src/components/wallet/PlayerWallet.test.tsx` | Pruebas de PostgreSQL, API, proveedores y presentación. |
| `docs/RIVIERA-ID-WALLET-FASE-1.md` | Informe y guía de operación. |

Se modificaron `src/components/jugadores/JugadorPublicFicha.tsx` y `src/components/admin/AdminDashboard.tsx` solo para insertar las secciones detrás de la bandera, `vercel.json` para dirigir las rutas PassKit a su función, `.gitignore` para materiales sensibles y `package.json` con su archivo de bloqueo para dependencias y pruebas.

Se reutilizan el cliente Supabase, la fábrica privada y el lector de cookies de `api/rivieracam/_lib`, la validación de formato de `rivieraIdDisplay.ts`, la identidad madre, el manifiesto, los PNG oficiales y los tokens existentes. La sesión de RivieraCam se mantiene separada. No hay cambios en estilos compartidos. Dependencias de ejecución añadidas: `passkit-generator` 3.7.1 para formato y firma PKCS #7 y `qrcode.react` 4.2.0 para generar el QR localmente. `node-forge` 1.4.5, también utilizado por PassKit, queda explícito en desarrollo para crear certificados temporales de prueba. `sharp` 0.34.5 pasa de desarrollo a ejecución para las imágenes del emisor. El cliente Google usa HTTP y criptografía de Node.

### Datos, control de concurrencia y seguridad

| Tabla | Justificación |
|---|---|
| `wallet_credentials` | Relación con identidad existente, referencia verificada, fechas, hashes de código y sesión. Índice parcial para una sola credencial sin revocar por identidad. Al eliminar la identidad la referencia queda nula y cesa la validación. |
| `wallet_passes` | Clave única por credencial y proveedor, emisión, último éxito, señal de guardado, versión, huella de contenido, intento, siguiente trabajo, bloqueo temporal y error controlado. |
| `wallet_devices` | Dispositivos Apple por credencial. Identificador protegido por HMAC y token de APNs cifrado con AES-256-GCM. |
| `wallet_audit` | Operaciones, administrador cuando corresponde, fechas, proveedor y errores clasificados. Los sondeos sin cambios actualizan la fecha sin añadir actividad redundante. |

Las cuatro tablas tienen RLS y no conceden acceso al navegador. Las funciones `wallet_manage`, `wallet_activate`, `wallet_logout`, `wallet_profile`, `wallet_pass_profile`, `wallet_claim` y `wallet_finish` solo están habilitadas para el servicio. El servidor nunca acepta del cliente nombre, posición ni puntos como datos válidos del pase. Se limita el acceso de escritura directo del servicio. No hay disparadores sobre tablas deportivas ni llamadas a Wallet durante el cierre de eventos.

El QR lleva una referencia aleatoria de credencial y autenticación HMAC ligada al uso de verificación. El secreto ApplePass es independiente por propósito. El QR no contiene nombre, correo, teléfono, Riviera ID ni permisos de modificación. Una captura se puede copiar. La validación requiere administrador autenticado y consulta vigente en servidor. Las futuras operaciones de valor necesitarán autorización adicional y desafío de uso único.

Las operaciones externas son reintentables. El servidor reclama cada trabajo con bloqueo de filas y `SKIP LOCKED`, libera trabajos abandonados a los dos minutos y descarta resultados con versión o bloqueo obsoletos. El estado se revisa en intervalos objetivo de 30 minutos. Un cambio confirmado solicita actualización, aunque el móvil puede tardar en recibirla. Tras fallos se esperan 1, 2, 4, 8 y 16 minutos. El sexto fallo pausa la ejecución automática hasta intervención. Revocar invalida inmediatamente la validación propia y solicita una baja externa. Una operación de proveedor ya iniciada puede terminar antes de recibir esa baja.

**Métricas.** Generada corresponde al registro de credencial. Activa indica activación web sin revocación. Emitida significa que el servidor preparó correctamente la respuesta firmada o el enlace de guardado. No demuestra descarga ni instalación. Apple informa registros de dispositivos y Google expone `hasUsers` como booleano. La aplicación muestra esas señales por separado. El estado registrado puede quedar desactualizado mientras se procesa la cola. Verificar siempre por servidor al tomar decisiones.


## Fase 1.1 · Foto y diseño de la credencial

### Origen y privacidad

La ficha oficial toma `riviera_jugadores.foto_url`. El flujo existente en `src/lib/rivieraJugadores/uploadAvatar.ts` escribe un JPEG cuadrado en `jugadores-avatars` con la ruta de cuenta y jugador, actualiza el mismo objeto y añade `?v=` con la fecha de subida. La migración 0136 puede propagar la misma URL entre fichas asociadas. Wallet no altera el original ni crea perfiles, columnas de foto, buckets o copias persistentes propias.

La función `wallet_pass_profile(uuid)` de 0184 amplía la proyección de 0183 solo para el servidor. Requiere la identidad oficial, la ficha canónica verificada, la activación y la ausencia de revocación. Se exige que la ficha de origen esté activa, tenga esa misma URL y sea la ficha canónica o una asociada a la misma identidad. El directorio debe corresponder al organizador o a una cuenta de alumno vinculada y activa. Como criterio conservador, ambas fichas deben tener `visible_publico` aunque 0175 permita abrir por ID perfiles fuera de listados. Si no se demuestra la titularidad o publicación, se muestra el isotipo. El control verifica la asociación de registros, sin reconocimiento facial.

El servidor acepta solo HTTPS del proyecto configurado bajo `supabase.co`, la ruta pública exacta del bucket, dos UUID y una versión numérica opcional. Rechaza dominios personalizados, enlaces firmados, redirecciones y otros parámetros. No envía tokens al descargar. Comprueba MIME, cabecera JPEG, límite de 512 KiB durante la lectura y hasta 4.194.304 píxeles en una imagen cuadrada. Sharp valida la decodificación y genera en memoria una copia de hasta 512 × 512 sin metadatos, conservando encuadre, proporciones y color. Los originales externos, no cuadrados o ilegibles quedan fuera. La vista requiere sesión y recibe el JPEG procesado en línea con `private, no-store`. La verificación administrativa del QR y el registro del dispositivo no solicitan la foto.

### Mismo pase, nueva foto

La cola existente conserva el serial de Apple y el ID de objeto de Google. El servidor respeta la versión de Storage y pide la imagen sin reutilizar la caché local. La huella v2 separa el SHA-256 de la foto procesada de la huella de los datos deportivos. Cambiar solo la URL de versión sin cambiar el contenido no dispara una actualización. Se vuelve a leer la imagen en cada revisión, incluso con la misma URL. Una caché intermedia puede tardar en reflejar cambios si se omite el versionado habitual.

Un timeout de tres segundos, un error de red, un 429 o un fallo 5xx permiten un segundo intento. Si falta la foto, se elimina, cambia su visibilidad o sigue inaccesible, el emisor utiliza el isotipo y vuelve a comprobarla en el siguiente ciclo. Esto puede mostrar temporalmente el isotipo durante una incidencia. Los fallos del proveedor usan los reintentos de la cola. La sincronización requiere el programador y la entrega al dispositivo puede demorarse. La revocación invalida la verificación propia de inmediato. No garantiza borrar capturas, archivos descargados ni copias que conserve un proveedor.

### Compatibilidad nativa y vistas web

| Entorno | Implementación y límite |
|---|---|
| Apple Wallet en iPhone | El paquete `generic` firmado incluye `thumbnail.png`, `thumbnail@2x.png` y `thumbnail@3x.png` a 90, 180 y 270 px. Estado en cabecera, nombre junto a la miniatura, ID y categoría en campos secundarios, rama y posición en auxiliares. Nivel y enlace en detalles. La baja omite retrato y QR. El sistema decide el tamaño final y puede truncar campos. [Guía visual de Apple](https://developer.apple.com/design/human-interface-guidelines/wallet/) y [Wallet Passes](https://developer.apple.com/documentation/walletpasses/). |
| Poster Generic y Apple Watch | Apple documenta `posterGeneric` en iOS y watchOS 27 o posteriores y permite conservar `generic` en el mismo paquete para versiones anteriores. Se mantiene únicamente el genérico clásico. Antes de activar el póster habría que validar el soporte del empaquetador, la firma, los recursos y los dos diseños con el mismo serial en equipos anteriores y nuevos. Apple Watch omite la miniatura y el reverso del pase. [Compatibilidad de Poster Generic](https://developer.apple.com/documentation/walletpasses/creating-a-poster-generic-pass). |
| Google Wallet en Android | El emisor sube el JPEG por HTTPS a `uploadPrivateImage` y enlaza `privateImageId` en `GenericObject.imageModulesData` para un solo objeto. Solo el isotipo usa una URL pública. La clase define posiciones, sin fotos de jugadores. Se crea o se añade la plantilla a la clase de la fase 1 si carece de una. Las filas agrupan categoría y foto, rama y ranking, nivel y estado. Se omiten datos ausentes. El enlace va en `linksModuleData`. La baja sustituye la imagen y marca el objeto inactivo. [GenericObject](https://developers.google.com/wallet/reference/rest/v1/genericobject) y [plantillas](https://developers.google.com/wallet/generic/resources/template). |
| Imágenes privadas de Google | `heroImage`, `logo` y `wideLogo` no aceptan este identificador privado. Google admite la imagen en el objeto del pase genérico estándar, excluye Generic Private Pass y describe la visualización web como funcionalidad en desarrollo. No se publica la foto para sortear esas restricciones. Si el proveedor rechaza la carga se registra el error de sincronización. [Secure Private Images](https://developers.google.com/wallet/generic/use-cases/secure-private-images). |
| Perfil web | Las vistas seleccionables son aproximaciones, incluso cuando falta la configuración de emisión. Solo la tarjeta usa grafito derivado del manifiesto, blanco, gris y el isotipo original. El contenedor conserva el branding del club. Las capturas locales de prueba usan nombre, ID, puesto y claves ficticios con la [fotografía de ejemplo de dominio público de NASA distribuida por scikit-image](https://scikit-image.org/docs/0.20.x/api/skimage.data.html#skimage.data.astronaut). No representan instalaciones en Wallet ni una afiliación de la persona retratada. |

### Comprobaciones del piloto

1. Preparar una base aislada con 0183 y 0184, vínculos de identidad, cuentas de alumno y Storage de prueba. Si ya hay migraciones posteriores, revisar el historial antes de aplicar versiones pendientes. No renumerar migraciones aplicadas.
2. Verificar que el empaquetado de servidor incluye Sharp con binarios para la plataforma, los PNG originales, el manifiesto y el distintivo autorizado. Comprobar la URL HTTPS del logo que carga Google y que el proyecto permite Secure Private Images. Usar una clase de prueba sin una plantilla ajena.
3. Emitir con foto y sin foto, actualizar el perfil, retirar la imagen, ocultar el perfil y revocar. Registrar el serial y el ID de objeto antes y después. Confirmar en iPhone y Android reales la legibilidad del QR, renovación por APNs, PATCH del objeto y presentación de los detalles. Probar una cuenta distinta y un dispositivo sin conexión. Las credenciales y dispositivos de emisores siguen pendientes.
4. Para retirar la ampliación, sustituir primero los retratos en pases instalados o revocarlos y verificar su actualización. Volver al código de fase 1 y ejecutar solo entonces `supabase/rollback-0184-wallet-player-photo.sql` en el entorno autorizado. La retirada de la función no borra imágenes ya entregadas.

## Configuración paso a paso

### Entorno aislado

1. Usar un proyecto Supabase de pruebas separado. Confirmar que refleja la versión de las tablas y RPC anteriores, incluida la función de posición oficial y `check_rate_limit`. El proyecto local guardado contiene una base hasta 0140 y el cambio 0141. Evitar asumir que reproduce el estado remoto. Verificar roles, RLS y permisos reales antes del piloto.
2. Aplicar **solo en la base de pruebas** las migraciones 0183 y 0184, en ese orden, después de verificar los prerrequisitos. Recargar el esquema de PostgREST si no detecta las funciones. Probar con un administrador maestro y perfiles de prueba con identidad global preexistente. No reproducir scripts históricos de Rewards.
3. Usar [wallet.env.example](../wallet.env.example) como inventario. La aplicación ya requiere sus variables públicas de Supabase. Configurar en el servidor `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` del mismo entorno. Mantener fuera del navegador las claves privadas, sus copias y los valores de servidor. Base64 solo codifica. Usar un gestor de secretos con acceso restringido y no pegar credenciales en el chat.
4. Establecer `WALLET_ORIGIN` como origen HTTPS exacto, sin ruta ni barra final, que sirve la ficha, API y recursos de prueba. Para desarrollo usar un servidor compatible con las funciones de Vercel y HTTPS en el mismo origen. El servidor de CRA por sí solo no sirve las API. Verificar que el enrutamiento de PassKit devuelve JSON o un pase y nunca el HTML de la SPA.
5. Generar una clave aleatoria de 32 bytes y guardar su representación Base64 como `WALLET_SECRET_BASE64`. Generar de forma independiente otro secreto aleatorio con al menos 32 caracteres para `WALLET_WORKER_SECRET`. Usar valores distintos en cada entorno. Evitar exposición en argumentos de procesos, logs o historial. Respaldar la clave de Wallet de forma segura. Cambiarla sin transición invalida QR y secretos ApplePass e impide leer registros de dispositivos.
6. Habilitar primero `WALLET_MODE=on` en el servidor de pruebas y `REACT_APP_RIVIERA_WALLET=true` al compilar el frontend de pruebas. Los valores por defecto están apagados. Verificar el flujo web antes de configurar proveedores. Cada proveedor se activa por disponibilidad de sus variables y recursos. La presencia de variables no garantiza credenciales válidas.
7. En un programador privado ya autorizado, proporcionar únicamente el origen y el secreto del trabajador y ejecutar `node scripts/wallet-worker.mjs` de forma periódica. La ruta protegida usa POST a `/api/wallet` con operación `worker` y autenticación Bearer. Cada lote toma hasta cuatro trabajos. `WALLET_WORKER_BATCHES` admite 1 a 50 y por defecto es 1. Una ejecución por minuto con un lote permite unas 120 revisiones por media hora en condiciones ideales. Medir duración, límites y coste antes de aumentar frecuencia o concurrencia. Alertar si hay retrasos o fallos. No se registró ninguna tarea externa.

### Apple Wallet

1. El responsable legal debe revisar la [inscripción en Apple Developer](https://developer.apple.com/programs/enroll/), utilizar una membresía válida o autorizarla por separado y registrar el Team ID en `APPLE_WALLET_TEAM_ID`. Usar una cuenta de la organización con doble factor y permisos para certificados.
2. En Certificates, Identifiers & Profiles, registrar un Pass Type ID exclusivo de pruebas y reservar otro para producción. Guardar el identificador exacto en `APPLE_WALLET_PASS_TYPE`. Seguir la [guía de identificadores y certificados](https://developer.apple.com/help/account/capabilities/create-wallet-identifiers-and-certificates/).
3. Crear una [solicitud de certificado en Acceso a Llaveros](https://developer.apple.com/help/account/certificates/create-a-certificate-signing-request/). Conservar la clave privada fuera del proyecto, subir únicamente el CSR a Apple y descargar el certificado de Pass Type ID. Exportar de forma protegida y convertir el certificado y la clave correspondientes a PEM. Obtener el certificado intermedio WWDR que corresponda a la cadena del firmante en [Apple PKI](https://www.apple.com/certificateauthority/).
4. Guardar los archivos PEM codificados en Base64 por separado en `APPLE_WALLET_CERT_BASE64`, `APPLE_WALLET_KEY_BASE64` y `APPLE_WALLET_WWDR_BASE64`. Si la clave PEM está cifrada, configurar `APPLE_WALLET_KEY_PASSWORD`. Verificar correspondencia de clave y certificado, cadena y vencimiento. Configurar avisos de renovación.
5. El propietario debe revisar y aceptar personalmente, si corresponde, la [licencia del distintivo oficial](https://developer.apple.com/wallet/add-to-apple-wallet-guidelines/). Descargar la versión SVG en español y colocar el archivo sin alteraciones en `public/wallet/apple.svg`. El botón permanece oculto mientras falte. Confirmar que tanto el navegador como la función Node encuentran este archivo y los PNG oficiales.
6. El servicio firma un pase genérico con serial estable, QR, URL de actualización y autenticación ApplePass. Habilitar entrada HTTPS a `/api/wallet-pass/v1/` y salida HTTP/2 a APNs. Verificar registro y baja en `devices/{device}/registrations/{passType}/{serial}`, consulta incremental con `passesUpdatedSince` y descarga en `passes/{passType}/{serial}`. La ruta de diagnóstico acepta solicitudes sin conservar los cuerpos. El aviso usa el certificado del pase y carga vacía. [Apple Wallet](https://developer.apple.com/wallet/) · [Wallet Passes](https://developer.apple.com/documentation/walletpasses/) · [Firma del paquete](https://developer.apple.com/documentation/walletpasses/building-a-pass) · [Servicio de actualizaciones](https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes).
7. En Safari de un iPhone real, validar descarga e instalación del archivo, registro, QR, actualización tras cambiar un dato exclusivamente en pruebas, recuperación, baja y marca de pase invalidado. Ensayar varios dispositivos y verificar el manejo de tokens caducados. No se ha hecho esta prueba.

### Google Wallet

1. Crear o seleccionar una organización y una cuenta emisora en [Google Pay & Wallet Console](https://pay.google.com/business/console/). Completar los datos empresariales y guardar el Issuer ID en `GOOGLE_WALLET_ISSUER_ID`. Consultar [Google Wallet](https://developers.google.com/wallet/).
2. Crear o seleccionar el proyecto aislado de Google Cloud, habilitar Google Wallet API, crear la cuenta de servicio y autorizar su correo en la consola del emisor con el rol Developer. No asignar permisos generales de propietario. Seguir la [configuración oficial de REST](https://developers.google.com/wallet/generic/getting-started/auth/rest).
3. Si las políticas de la organización permiten claves descargables, llevar el JSON de la cuenta directamente al gestor de secretos, guardar su contenido codificado en Base64 en `GOOGLE_WALLET_ACCOUNT_BASE64` y eliminar copias de trabajo por el procedimiento interno. Si la organización exige firma administrada sin archivos, se requiere adaptar el firmante antes de activar Google. No debilitar su política.
4. Habilitar cuentas de prueba en modo demo. El adaptador usa [Generic Pass](https://developers.google.com/wallet/generic) porque la credencial representa identidad deportiva. [Loyalty](https://developers.google.com/wallet/retail/loyalty-cards) se evaluará de nuevo si se aprueba la fase 2. La clase se crea con restricción de [un titular y varios dispositivos](https://developers.google.com/wallet/reference/rest/v1/MultipleDevicesAndHoldersAllowedStatus). Usar emisores separados para evitar cruce de entornos.
5. Verificar creación o recuperación de clase y objeto, QR, origen permitido, botón oficial y [JWT firmado](https://developers.google.com/wallet/generic/use-cases/jwt). El JWT de guardado contiene la referencia al objeto. Tratar el enlace como privado, sin analítica ni registros de su contenido. Las actualizaciones usan REST y el estado de baja es `INACTIVE`. La lectura de [GenericObject](https://developers.google.com/wallet/generic/rest/v1/genericobject) permite consultar `hasUsers`.
6. En Android físico, guardar, volver a abrir, comprobar actualización y desactivación y probar que una segunda cuenta no puede apropiarse del pase. Revisar también la eliminación antes de confiar en las señales de guardado. Para producción, preparar el perfil empresarial y conservar evidencias de prueba y solicitar [acceso de publicación](https://developers.google.com/wallet/generic/getting-started/request-publishing-access) solo cuando se autorice.

### Costos de referencia

- Apple requiere membresía válida para firmar. El [Apple Developer Program](https://developer.apple.com/programs/whats-included/) indica **99 USD por año** o equivalente local donde esté disponible. Si la organización ya es miembro, no se presupuesta una segunda membresía.
- No se identificó tarifa por pase en las guías de emisión de Google consultadas. Verificar condiciones de cuenta y facturación de servicios Cloud antes de habilitarlos. La solución no utiliza un intermediario.
- La infraestructura puede ser incrementalmente gratuita dentro de los planes existentes. Como referencia opcional, [Supabase Pro](https://supabase.com/pricing) parte de 25 USD al mes y [Vercel Pro](https://vercel.com/pricing) de 20 USD al mes. Si se contrataran las dos bases y Apple, la referencia sería 639 USD el primer año antes de impuestos, consumo, proyectos adicionales, custodia de secretos, programador y soporte. No es una cotización del entorno real. No se contrató nada.


## Pruebas y límites de la validación

Se ejecutó una copia temporal aislada con Node 22.20.0, valores públicos ficticios de Supabase y la bandera web encendida. Las credenciales de prueba para firma se generaron en memoria. No se utilizaron jugadores reales ni servicios externos de emisión.

| Prueba | Resultado observado |
|---|---|
| `npm run typecheck` y ESLint de los archivos TS, TSX, JS y MJS tocados con cero advertencias permitidas | Aprobados. |
| `CI=true npm run test:ci -- --maxWorkers=3` | En `afd2bef9` con Wallet pasaron 483 suites y 3272 pruebas. Se omitieron 14 suites y 121 pruebas. Hubo un fallo en Liga. La misma base sin cambios de Wallet tuvo 3268 aprobadas y el mismo único fallo. En la primera comprobación sobre la versión anterior pasaron 3251 sin fallos. |
| `npm run test:wallet` | 10 pruebas del servidor aprobadas. PGlite con esquema mínimo, API mediante transporte Supabase de prueba, cifrado y QR, control de acceso, API Google simulada y paquete Apple de laboratorio. |
| `npm run build` | Compilación correcta. Persisten mensajes informativos sobre Browserslist y tamaño de bundle. |
| Chromium local con datos ficticios | Ambas vistas de React en Chrome sin red a 320, 390, 430, 768 y 1080 px sin desbordamiento horizontal. jsQR leyó los diez QR y el servidor local comprobó su firma de prueba. Capturas de las vistas a 430 px entregadas aparte. |
| `npm run lint:sql` | Sigue fallando por los mismos 538 patrones del esquema base de la fase 0. No marca el SQL nuevo. |
| `git diff --check` | Correcto. |

Se probaron denegación a anónimo y usuario sin rol, código erróneo y caducado, consumo único, nueva autorización, cierre de sesión, perfil inactivo, cambio de categoría, exclusión de un segundo trabajo, expiración del bloqueo, seis errores, reanudación, revocación durante la emisión y protección del rollback. En HTTP se probaron la bandera, cookie, límite de peticiones, trabajador, autenticación ApplePass, altas, bajas y consulta incremental. Los ensayos de Google verificaron criptográficamente el JWT contra la clave pública temporal. Para Apple se generó un paquete con firma de prueba y se comprobó su contenido y la representación de baja. No equivale a una firma válida para Apple.

En 1.1 se verificaron titularidad, propagación entre fichas, visibilidad, control de acceso previo a la descarga, respuesta sin URL, eliminación de EXIF, rechazo de orígenes ajenos, archivos inválidos y excesivos, reintento y recuperación, sustitución por el isotipo y cambios sin duplicados. Se extrajeron y comprobaron los tres PNG y sus huellas en el manifiesto del paquete de laboratorio. La API simulada de Google recibió los bytes JPEG y se comprobó que la imagen privada pertenece solo al objeto, se reutiliza ante cambios deportivos y desaparece al retirar la foto o revocar.

**Regresión de referencia.** En la base `afd2bef9` la prueba `Duelo2v2Nuevo.convocatoria.test.tsx:373` prohíbe el texto `ConvocatoriaWhatsAppPanel` en Liga. El nombre existente `FlexConvocatoriaWhatsAppPanel` coincide con ese patrón. Se reprodujo contra una copia limpia del commit. No se modificaron ni el test ni Liga.

**Pruebas pendientes.** Supabase y PostgREST completos con esquema y datos de prueba representativos, aislamiento entre clubes, activación desde el perfil integrado, recuperación tras cambio de titular, concurrencia con conexiones PostgreSQL independientes, enrutamiento Vercel, APNs, Google demo y dispositivos reales. PGlite usa una sola instancia y no sustituye una prueba de carga distribuida. Medir el costo de la consulta de posición por jugador y dimensionar el programador en el piloto. No se corrigieron ni se volvieron a ejecutar las integraciones históricas opcionales de Rewards que tuvieron 17 fallos en fase 0. El lint general de la fase 0 tenía 81 errores y una advertencia ajenos al cambio.

## Operación, riesgos y reversión

- **Desactivación de nuevas emisiones.** Establecer `WALLET_MODE=maintenance`. Se detienen acceso de jugadores, códigos y emisión. Permanecen administración, trabajo pendiente, verificación y servicio Apple. Desactivar la bandera de compilación para retirar las secciones del frontend cuando corresponda. La bandera de UI por sí sola no controla el servidor.
- **Apagado total.** `WALLET_MODE=off` bloquea también la actualización de pases existentes. Usarlo antes del alta o tras una retirada planificada. Un pase ya guardado puede seguir visible sin conexión. El servidor decide vigencia.
- **Incidente.** Ante acceso indebido, detener altas, revocar registros afectados, mantener los canales de baja, conciliar errores y conservar auditoría. Rotar credenciales de proveedor siguiendo sus procedimientos. No destruir la clave de Wallet sin plan de transición. El servicio actual utiliza una clave raíz por entorno y no incluye rotación transparente.
- **Código y datos.** La reversión de código debe mantener las rutas necesarias para pases existentes. Tras retirar 0184, la retirada SQL mediante `supabase/rollback-0183-riviera-id-wallet.sql` se probó con tablas vacías y aborta si ya hay credenciales. Con historial, mantener tablas, respaldar y acordar conservación o anonimización. No restaurar toda la base ni borrar perfiles deportivos para retirar Wallet.
- **Control del piloto.** Aprobar quién puede verificar, cómo documentar el proceso sin almacenar documentos personales, tratamiento de menores, gestión de dispositivos perdidos, retención de auditoría, responsables de claves, presupuesto y capacidad. Los códigos son secretos de un solo uso. La verificación humana y la protección del primer enlace de guardado son importantes incluso con controles criptográficos.
- **Riesgos heredados.** Las reservas de Rewards, disparadores repetidos y pruebas sensibles a la fecha se mantienen aislados. Esta fase no depende de saldos ni duplica mecanismos de acreditación.

## Evolución permitida más adelante

La proyección común puede recibir campos aprobados y versionados después de resolver la conciliación de Rewards. Los adaptadores pueden incorporar relevancia geográfica y futuras fuentes, con permisos independientes. No se instalaron rastreadores ni se recopila ubicación. La ubicación de un pase no acredita asistencia.

Apple reserva los mensajes de cambio para información importante del pase. Google limita los mensajes que generan aviso y controla la proximidad. No usar la sincronización para campañas indiscriminadas. Evaluar la ficha y el correo existente con consentimiento específico antes de abrir otros canales. [Guía de interfaz de Apple](https://developer.apple.com/design/human-interface-guidelines/wallet/) · [Avisos y proximidad en Google](https://developers.google.com/wallet/generic/use-cases/trigger-push-notifications).

**Siguiente decisión.** Aprobar un piloto de fase 1 en entorno separado con cuentas de prueba y responsables definidos. Antes de la fase 2 deben verificarse ambas instalaciones y bajas reales y resolver las discrepancias de Rewards bajo autorización independiente.
