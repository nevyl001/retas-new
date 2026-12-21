# Riviera ID Wallet y Riviera Network Check-in

**Estado de laboratorio.** La integración queda apagada por defecto. La prueba de Google de la fase 1.3 correspondió a objetos de demostración distintos. No se renovaron enlaces ni se enviaron cambios a proveedores en esta fase.

## Auditoría previa y alcance

En la copia de desarrollo de retas-new-main, la rama feature/riviera-id-wallet partía de a355e661. Se conservaron aa069ccc (emisión y fotos), 3edbf775 (controles de entorno), a355e661 (piloto) y el ajuste local de mayúsculas de estados observado en Google. La copia principal con cambios locales se mantuvo aparte. Main tenía 22 commits exclusivos al revisar y la rama tenía cuatro antes del cierre. Las migraciones 0186 y 0187 existen en main. Por eso se reservaron 0188 y 0189 para Wallet. Revisar divergencia antes de cualquier integración futura.

La auditoría local incluyó las migraciones, los servicios, el panel maestro, el inicio del organizador, la ficha, las rutas y el aviso de privacidad. No se leyó la base de datos remota. Las visitas de red no tenían un registro apropiado que pudiera reutilizarse. Las operaciones de Rewards y las participaciones deportivas tienen otras finalidades. Las tablas de Wallet existentes permiten reutilizar identidad, auditoría, arrendamiento de trabajos y pases.

Plan aplicado en orden.

1. Mantener la identidad canónica y centralizar la lectura deportiva.
2. Separar correo, comprobación presencial de teléfono y sesión de emisión.
3. Añadir permisos de club, visitas, anulación e historial privado.
4. Integrar en la ficha, inicio de club y administración. Verificar localmente y conservar el apagado.

## Datos y fuentes

| Dato | Origen y límite |
| --- | --- |
| Identidad | riviera_official_player_identity, canonical_riviera_jugador_id y riviera_jugadores. Una credencial vigente por official_player_key y un pase por proveedor. Una baja y reposición puede generar otro serial. Las visitas siguen la clave oficial. |
| Posición México | wallet_profile llama a riviera_ranking_posicion_sitio_oficial_global, que consulta riviera_ranking_sitio_oficial_global por categoría y rama. Ver riviera-official-site-ranking-fix-nulls.sql y listOfficialSiteJugadoresRankingGlobal. |
| Puntos | riviera_official_display_puntos_for_jugador y updated_at de riviera_official_player_totals. La fecha corresponde a los puntos. No hay fecha de publicación nacional ni temporada acreditada en la fuente inspeccionada. No se inventan. El cliente del sitio tiene una ruta de respaldo local cuando falta ROMC. Wallet conserva «Sin clasificación nacional» y no usa ese respaldo para adjudicar puestos. Verificar equivalencia en un entorno autorizado antes de lanzar. |
| Clubes | get_public_career_jugador_ids y riviera_list_participaciones_for_jugador_ids con anfitrión de la participación. Se excluyen ajustes manuales. get_organizador_display_name y riviera_ranking_posicion_jugador_por_organizador de 0024, con categoría y rama del perfil. Un club solo visitado no recibe posición ni puntos inventados. Los registros sin anfitrión identificable no se adjudican a un club. |
| Partidos | El mismo computePublicProfileStats de la ficha se trasladó sin cambiar las reglas a profileStats.ts. historialDisplay.ts lo vuelve a exportar. Wallet usa las participaciones y recurre a jugador_stats solo sin historial. Los partidos incluyen empates, el porcentaje usa ganados y perdidos. Las modalidades siguen la ficha, incluso la agrupación de duelos con retas. Los títulos requieren marca de campeón en Torneo Express. |
| Fotografía | Se mantiene wallet_pass_profile, la comprobación del origen y la versión derivada para el pase. No se altera el original. Sin retrato se usa el isotipo en el pase. No se autoriza check-in sin foto verificable. |

La comprobación de fuentes fue de código y contratos locales con datos sintéticos. Antes del piloto contrastar empates, temporadas si existen fuera del repositorio, perfiles vinculados, cambios de categoría, eventos anulados y límites de historial con la web oficial. Medir latencia en jugadores con carreras largas. El cálculo local consulta una posición por anfitrión y no limita la red a una cantidad fija.

## Identidad y seguridad

La ficha compartida de JugadorPublicFicha muestra la sección solo bajo las banderas de Wallet y un Riviera ID válido. El contexto de un organizador no cambia el titular. PlayerWallet solicita ambos datos y normaliza correo, dígitos y prefijo mexicano +52. Se comprueban exclusivamente los datos del perfil canónico activo y público. La respuesta de solicitud es uniforme y tiene una espera mínima. La latencia externa aún puede variar.

El transporte usa el proveedor Resend ya previsto por la plataforma. El OTP de seis cifras se genera con fuente segura, se protege mediante HMAC separado por finalidad, cookie de navegador y Riviera ID. Un reto por identidad, cinco minutos, cinco intentos, un envío cada 60 segundos y hasta tres por ventana de una hora. Hay control adicional por IP. No se devuelve ni se escribe el OTP en registros. Los cambios de versión de la ficha invalidan el desafío. El cliente solo puede solicitar un correo al destino registrado. Las respuestas de envío no prueban entrega.

**El correo confirmado no inicia sesión.** Supabase local tiene desactivados SMS y Twilio. El jugador presenta una referencia vinculada a una cookie Secure, HttpOnly y SameSite Strict durante cinco minutos. El administrador maestro debe cotejar en persona la identidad, consultar el número registrado por la vía privada autorizada, llamar a ese número y constatar la recepción en el dispositivo presente antes de aprobar. Rechazar capturas o referencias reenviadas. La declaración humana queda auditada, el servidor no observa la llamada. Si esa comprobación no es posible, no emitir. No hay verificación telefónica automática. La referencia sola no permite canjear el acceso.

Si faltan datos, el titular acude al administrador. En Identificar titular se admite completar campos vacíos tras comprobar titularidad presencial y autorización. La función protege los valores existentes, deja auditoría y exige iniciar el proceso de verificación. Rectificaciones de datos existentes deben seguir el procedimiento privado del titular. No hay editor público.

La sesión de emisión dura como máximo ocho horas. Una nueva autorización reemplaza el acceso anterior. En escritorio, el QR de continuación usa un secreto aleatorio con huella guardada, fragmento de URL, vigencia de 90 segundos y canje único ligado a la sesión. Su canje rota la sesión sin ampliar su vigencia. Escanear en privado. Quien obtenga el QR de transferencia dentro de esa ventana podría canjearlo primero. Distinguirlo del QR deportivo, que únicamente permite comprobar vigencia y acceder al perfil. El QR deportivo admite el formato RO1 anterior en el lector. Una copia de este código no demuestra presencia.

## API y permisos

Se reutiliza POST /api/wallet con comprobación de origen, JSON, límites y respuestas privadas sin caché. Las funciones SQL nuevas son para service_role. Navegador y app no reciben la clave del servidor.

| Acción | Autorización |
| --- | --- |
| sendOtp, confirmOtp, activate | Perfil admitido, reto y aprobación por fases. |
| authenticity | QR firmado y credencial vigente. Solo vigencia y enlace público. |
| view, issue, visits, mobile, logout | Cookie de sesión y mismo Riviera ID. redeem consume el ticket móvil. |
| lookup, contacts, completeContact, authorize, list, history, revoke, sync, verify | Token de Supabase y admin_users. El panel devuelve indicadores de contacto, no los contactos. |
| network con club, scan, confirm, void, insights | Usuario autenticado y habilitado en organizador_game_modes. Exclusión de cuentas solo de alumno. El club se deriva del usuario, igual que en la política de acceso propia actual. No se delega a empleados ni se aceptan identificadores de club del navegador. |
| network con overview, grant, settings, all | Administrador maestro. La bandera privada prevalece sobre los controles del panel. La configuración mostrada no es una prueba de conexión al proveedor. |
| worker | Secreto privado existente. Cuatro trabajos por invocación. |

El escáner usa jsQR en el dispositivo. La cámara exige HTTPS y permiso del navegador. También admite el contenido completo del QR. El servidor devuelve exclusivamente la revisión necesaria y un comprobante de 90 segundos ligado al administrador, credencial, método, fotografía, identidad e identificador de operación. Confirmar únicamente tras comparar a la persona presente. El método es un dato informativo del cliente. Nunca sustituye la firma.

La transacción bloquea la credencial, valida permisos, vigencia y foto, aplica el intervalo configurado por jugador y club, conserva un UUID de idempotencia y programa Wallet. En caso de respuesta perdida, repetir la misma confirmación dentro de la ventana o revisar historial antes de escanear de nuevo. La anulación conserva motivo, actor y hora y excluye la visita de los indicadores. No hay ubicación continua. El historial privado se pagina de 25 en 25. Los cortes usan America/Mexico_City para toda la red en esta versión. Recurrentes son personas con más de una visita válida dentro del periodo consultado. Nuevos son quienes tienen su primera visita válida del ámbito en ese periodo.

## Wallet y eventos

Google utiliza un objeto por credencial, plantilla de tres filas, imagen privada únicamente cuando esté autorizada, campos de texto y enlace al perfil. La clase se configura para un titular con varios dispositivos. Apple usa un pase genérico, miniatura, cabecera, campos secundarios, auxiliares y reverso con sharingProhibited. El proveedor decide la composición final. Los pases resumen hasta seis clubes en detalles. El área privada muestra la lista completa, incluidas visitas. La URL pública no revela el historial de visitas. Una firma de instalación no acredita al usuario de la cuenta del dispositivo. Ver [GenericObject](https://developers.google.com/wallet/reference/rest/v1/genericobject), [imágenes privadas](https://developers.google.com/wallet/generic/use-cases/secure-private-images) y [pase genérico de Apple](https://developer.apple.com/documentation/walletpasses/creating-a-generic-pass).

wallet_passes conserva la cola persistente. Confirmar o anular adelanta next_sync y cambia la versión dentro de la transacción. Los proveedores se consultan después, de forma independiente. El ciclo ordinario vuelve a evaluar cada pase cada 30 minutos, también cuando otra persona altera la clasificación. La huella incluye visitas, puntos, clubes, estadísticas y foto. Se evitan escrituras iguales y se conserva la consulta de instalación de Google mientras esté pendiente. Seis fallos consecutivos detienen el trabajo hasta reintento autorizado. Una respuesta obsoleta no cierra una versión posterior. No se garantiza entrega instantánea ni una notificación visible.

El registro wallet_network_audit identifica confirmaciones y anulaciones por visita. Un consumidor futuro debe deduplicar por visita y operación, consultar el estado vigente y compensar anulaciones. notifications.js prepara resúmenes a partir de cambios aceptados, permisos y preferencias. No existe envío ni consumidor activo. No se crean beneficios, puntos, créditos, saldos ni reservas. No se modificó Rewards.

## Pruebas y configuración

- Node 22.20 utilizado localmente. Verificar que la plataforma de ejecución empaqueta el módulo TypeScript compartido de estadísticas antes del piloto. Instalar las dependencias del lockfile en un entorno aislado.
- Aplicar solo en una base de pruebas autorizada las dependencias existentes y las migraciones 0183, 0184, 0188 y 0189 en ese orden. Revisar concesiones, RLS, funciones, titularidad, permisos y posibles disparadores del editor de contactos. No se ha ejecutado ninguna migración remota.
- Mantener REACT_APP_RIVIERA_WALLET=false. Usar exclusivamente WALLET_MODE=pilot, REACT_APP_RIVIERA_WALLET_PILOT=true, WALLET_PILOT_PROJECT_REF, WALLET_PILOT_IDS con identidades sintéticas y la ruta /ranking/jugador/RIV-XXXXXXXX#wallet-pilot. No habilitar proyectos productivos. Configurar en privado WALLET_ORIGIN, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, WALLET_SECRET_BASE64 y WALLET_WORKER_SECRET. REACT_APP_SUPABASE_URL y la clave anónima corresponden al mismo proyecto de pruebas.
- WALLET_OTP_EMAIL desactivada por defecto. Solo en el piloto autorizado, conectar RESEND_API_KEY y RESEND_FROM del transporte existente y probar entrega a buzones controlados. No contratar ni enviar automáticamente.
- WALLET_NETWORK_ENABLED desactivada por defecto. Para pruebas con permiso, tras aislar el entorno, configurar true, habilitar la red en el panel maestro con intervalo explícito en minutos y autorizar únicamente las cuentas de prueba. La red y cada club parten apagados. El intervalo de las capturas es ilustrativo.
- Ver la configuración de [Google](WALLET-GOOGLE-1.2.md) y [Apple](WALLET-APPLE-1.2.md). GOOGLE_WALLET_ISSUER_ID y GOOGLE_WALLET_ACCOUNT_BASE64 son de servidor. Mantener WALLET_PILOT_GOOGLE_PHOTOS y WALLET_APPLE_ENABLED apagadas hasta contar con permisos y materiales oficiales. No reutilizar objetos de producción. Comprobar la publicación y la clase en la consola antes de emitir. Evitar una clase compartida con producción. Programar el worker de forma privada según la guía [del piloto](WALLET-PILOTO-1.3.md).
- Probar en Android y iPhone físicos con titular y clubes ficticios. Validar correo, teléfono presencial, recuperación, QR móvil, instalaciones, foto, actualización por un tercero, rechazo de doble visita, anulación, desconexión del proveedor, reintento, revocación y consulta desde otro club. Comparar contra los registros de la base aislada. No se ejecutaron estas pruebas físicas.

## Resultados locales

- 19 pruebas Node aprobadas en api/_wallet. Incluyen PostgreSQL en memoria con contratos deportivos simulados, migraciones y reversión, OTP, suplantación, recuperación, ocho clubes deportivos, un club sin competencia, verificaciones de QR, permisos, idempotencia, anulación, transferencia, notificaciones sin envío, reintentos y respuestas desordenadas.
- Dos solicitudes simultáneas en PGlite comparten un motor que serializa consultas. Falta una prueba con conexiones PostgreSQL independientes bajo carga.
- TypeScript, ESLint de los archivos tocados, git diff --check y compilación optimizada aprobados. Aviso de antigüedad de Browserslist.
- Ficha y Wallet en Jest, 15 pruebas aprobadas. Suite general con 3273 aprobadas, 121 omitidas y un fallo histórico en Duelo2v2Nuevo.convocatoria.test.tsx, que comprueba la ausencia de ConvocatoriaWhatsAppPanel en Liga. Nueve suites con Rewards en su nombre aprobadas. Sin auditoría financiera remota.
- Capturas de Chrome con componentes reales, datos y respuestas simulados, imagen pública de muestra y ninguna cuenta personal. Entrada de dos clubes y contexto global, vista móvil a 390 px, QR de ambas vistas decodificados y vídeo sintético leído desde el escáner. No se probó una cámara física ni un Wallet nativo. No se enviaron correos ni se hicieron llamadas reales al emisor en esta fase.

## Privacidad, bloqueos y reversión

La finalidad es reconocer al titular, validar presencia, mostrar actividad privada y generar indicadores operativos. La fotografía se compara visualmente, sin reconocimiento biométrico automatizado. El aviso actual en PrivacidadTerminosPage.tsx menciona historial deportivo, pero restringe otras finalidades y el intercambio de datos. Antes de usuarios reales, revisar con responsable de privacidad las visitas con fecha y club, los proveedores, destinatarios, consentimiento aplicable, transferencias, medidas de seguridad, atención ARCO y menores si corresponde. Ver la [LFPDPPP vigente](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf). Esta revisión técnica no certifica cumplimiento.

El reto y la sesión caducan, pero la caducidad lógica no borra físicamente los datos. La bitácora y las anulaciones se conservan. Falta aprobar plazos de conservación y procedimientos de eliminación o anonimización para pruebas, visitas, referencias caducadas, registros y copias. El bloqueo de activación incluye esta definición y la revisión del acceso al almacenamiento original de fotografías. No introducir datos reales ni registrar cuerpos HTTP, cookies, OTP, enlaces o imágenes en telemetría.

Para desactivar, detener el registro y emisión mediante banderas, cerrar solicitudes, tramitar las bajas de pases emitidos y comprobar la cola antes de apagar el worker. Respaldar y volver al código compatible con 0183 y 0184. Con ventana de mantenimiento autorizada, ejecutar primero rollback-0189-wallet-network.sql y después rollback-0188-wallet-global.sql. La primera reversión archiva visitas, permisos y auditoría en wallet_archive y retira los campos nuevos. La segunda invalida accesos temporales. No deshacen ediciones autorizadas del perfil, instalaciones ni objetos remotos. Antes de reinstalar, reconciliar explícitamente el archivo y las visitas, sin borrar registros. Las reversiones se probaron únicamente en el motor local.

## Inventario de archivos de esta entrega

- api/_wallet/apple.js
- api/_wallet/core.js
- api/_wallet/fields.js
- api/_wallet/global.test.js
- api/_wallet/google.js
- api/_wallet/http.test.js
- api/_wallet/network.js
- api/_wallet/network.test.js
- api/_wallet/notifications.js
- api/_wallet/otp.js
- api/_wallet/photo.test.js
- api/_wallet/providers.test.js
- api/_wallet/service.js
- api/wallet.js
- docs/WALLET-NETWORK-1.4.md
- package-lock.json
- package.json
- public/wallet/mobile.html
- public/wallet/mobile.js
- public/wallet/verify.html
- public/wallet/verify.js
- src/components/home/HomeDashboard.tsx
- src/components/jugadores/JugadorPublicFicha.tsx
- src/components/wallet/AdminWallet.tsx
- src/components/wallet/Network.tsx
- src/components/wallet/PlayerWallet.test.tsx
- src/components/wallet/PlayerWallet.tsx
- src/components/wallet/WalletPreview.tsx
- src/components/wallet/client.ts
- src/components/wallet/network.css
- src/components/wallet/wallet.css
- src/lib/rivieraJugadores/historialDisplay.ts
- src/lib/rivieraJugadores/profileStats.ts
- supabase/migrations/0188_wallet_global.sql
- supabase/migrations/0189_wallet_network.sql
- supabase/rollback-0188-wallet-global.sql
- supabase/rollback-0189-wallet-network.sql
