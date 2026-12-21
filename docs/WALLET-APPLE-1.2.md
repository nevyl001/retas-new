# Apple Wallet · Piloto de Riviera ID en iPhone

**Estado pendiente de prueba física.** Esta guía prepara un emisor web con PassKit y Node. No se necesita publicar una app de iOS para distribuir un pase por la web. Usar solo el entorno de pruebas descrito en [Activación](RIVIERA-ID-WALLET-FASE-1.2.md). Las altas, contratos, pagos y conexiones externas requieren autorización independiente.

## 1. Cuenta y equipo

1. Comprobar si Riviera Open ya tiene un equipo en [Apple Developer](https://developer.apple.com/account/). Conservar la titularidad en la organización y activar doble factor. Para una inscripción nueva, el representante con autoridad legal inicia [Enroll](https://developer.apple.com/programs/enroll/), selecciona organización e indica la entidad legal, D‑U‑N‑S cuando corresponda, correo corporativo y sitio público asociado. Detenerse antes de contratar. Apple indica 99 USD por año, con precio local según país.
2. En Membership details, copiar el **Team ID** a `APPLE_WALLET_TEAM_ID`. El alta de certificados requiere Account Holder o Admin. No utilizar la contraseña del Apple Account en el servidor.
3. En Certificates, Identifiers & Profiles → Identifiers → + → Pass Type IDs, registrar una descripción y un ID exclusivo de piloto. Ejemplo sujeto a disponibilidad `pass.com.rivieraopen.rivieraid.pilot`. Copiarlo literalmente a `APPLE_WALLET_PASS_TYPE`. Reservar otro para una futura producción. [Procedimiento oficial de IDs y certificados](https://developer.apple.com/help/account/capabilities/create-wallet-identifiers-and-certificates/).

## 2. Firma y manejo de material privado

1. En el Mac de custodia, abrir Acceso a Llaveros → Asistente para Certificados → Solicitar un certificado a una autoridad de certificación. Introducir el correo del responsable y un nombre descriptivo. Guardar la solicitud en disco. La clave privada permanece en el llavero. [Creación del CSR](https://developer.apple.com/help/account/certificates/create-a-certificate-signing-request/).
2. En Certificates → + → Services → Pass Type ID Certificate, elegir el identificador del piloto. Subir **solo el CSR**, descargar el certificado y abrirlo en ese Mac. En Mis certificados debe desplegarse su clave privada. Exportar esa identidad como `.p12` protegido. Evitar duplicar el identificador registrado.
3. Obtener de [Apple PKI](https://www.apple.com/certificateauthority/) el intermedio que firmó la hoja. Apple asocia los certificados Pass Type ID a [WWDR G4](https://developer.apple.com/help/account/certificates/wwdr-intermediate-certificates/). Verificar siempre emisor, vigencia y cadena. No usar un certificado de distribución de apps.
4. En un directorio vacío y privado **fuera de Git** con el material del piloto, estos comandos convierten formatos locales. Los nombres son ilustrativos. Introducir las contraseñas únicamente en los prompts de OpenSSL. El último comando verifica el emisor intermedio seleccionado, sin sustituir la comprobación de confianza contra la raíz oficial.

```sh
umask 077
openssl x509 -inform DER -in pass.cer -out signer.pem
openssl x509 -inform DER -in AppleWWDRCAG4.cer -out wwdr.pem
openssl pkcs12 -in identidad.p12 -nocerts -out signer-key.pem
openssl x509 -in signer.pem -noout -subject -issuer -dates
openssl verify -partial_chain -CAfile wwdr.pem signer.pem
```

5. Guardar en el gestor de secretos el Base64 de cada PEM **una sola vez**, sin saltos. Por ejemplo, codificar directamente a un archivo protegido con `openssl base64 -A -in signer.pem -out signer.b64` y cargar el archivo mediante la interfaz de secretos. Repetir para los otros PEM. Eliminar los temporales conforme al procedimiento de custodia. Base64 no cifra.

| Entrada del servidor | Contenido |
|---|---|
| `APPLE_WALLET_CERT_BASE64` | Base64 de signer.pem |
| `APPLE_WALLET_KEY_BASE64` | Base64 de signer-key.pem |
| `APPLE_WALLET_KEY_PASSWORD` | Contraseña del PEM cifrado, diferente de la del contenedor si se eligió otra |
| `APPLE_WALLET_WWDR_BASE64` | Base64 de wwdr.pem |
| `APPLE_WALLET_PASS_TYPE`, `APPLE_WALLET_TEAM_ID` | UID y OU verificados en el certificado |

6. Obtener el distintivo oficial en español conforme a las [condiciones de Apple](https://developer.apple.com/wallet/add-to-apple-wallet-guidelines/). El titular debe revisar la licencia. Falta `public/wallet/apple.svg`. El botón se oculta mientras falte. Comprobar que el empaquetador de funciones incluya los PNG, ese SVG, Sharp y el manifiesto. Ejecutar la comprobación local de [Activación](RIVIERA-ID-WALLET-FASE-1.2.md) con `apple`. Preparar alertas a 60, 30 y 7 días del vencimiento. Al renovar mantener equipo, ID, seriales, origen y secretos de actualización.

## 3. Qué firma el proyecto

La operación autenticada `issue` de `api/wallet.js` llama a `api/_wallet/apple.js`. El generador forma un paquete `generic`, crea el manifiesto y la firma PKCS #7 con el intermedio y devuelve `application/vnd.apple.pkpass`. La prueba local inspecciona ZIP, QR, huellas y miniaturas con certificado de laboratorio. La cadena Apple y la aceptación por iOS siguen pendientes. [Construcción del pase](https://developer.apple.com/documentation/walletpasses/building-a-pass).

El anverso contiene logo, estado, nombre, foto, ID, categoría y, cuando proceda, rama y posición. El nivel y el enlace van en detalles. La miniatura ocupa hasta 90 pt y se entrega en PNG de 90, 180 y 270 px. iOS decide el recorte y la tipografía. Revisar nombres largos y contraste. No se promete foto en Apple Watch. Se conserva el formato clásico y no se activa [Poster Generic](https://developer.apple.com/documentation/walletpasses/creating-a-poster-generic-pass). [Guía de diseño](https://developer.apple.com/design/human-interface-guidelines/wallet/).

## 4. Servicio web y APNs

1. Fijar `WALLET_ORIGIN` a un origen HTTPS estable del piloto. El pase contiene ese origen más `/api/wallet-pass`. El rewrite de `vercel.json` debe conservar ruta y consulta al llegar a `api/wallet-pass.js`. Permitir el protocolo PassKit sin pantalla de login del alojamiento. Mantener sus validaciones internas y no registrar URLs completas, cabeceras, cuerpos ni tokens. Una respuesta HTML de la SPA indica enrutamiento incorrecto.
2. Con `P` igual al Pass Type ID, `S` al serial y `D` al identificador de dispositivo, comprobar estas rutas bajo `/api/wallet-pass/v1` en el piloto.

| Operación | Evidencia esperada |
|---|---|
| POST `devices/D/registrations/P/S` | ApplePass válido y pushToken, 201 inicial o 200 al repetir. Dispositivo registrado una vez. |
| GET `devices/D/registrations/P?passesUpdatedSince=…` | 200 con seriales del dispositivo y lastUpdated, o 204 sin novedades. Tratar D como confidencial. |
| GET `passes/P/S` | ApplePass válido, 200 con el paquete actualizado y Last-Modified. Probar rechazo sin token. |
| DELETE `devices/D/registrations/P/S` | 200. Desinstalar en un dispositivo no revoca globalmente. |
| POST `log` | 200 sin almacenar el contenido de diagnóstico. |

3. Permitir HTTP/2 saliente a `api.push.apple.com:443`. El adaptador usa el certificado de firma, su clave, el tema del Pass Type ID, el token registrado y el cuerpo `{}`. No se configura una clave APNs de una app independiente. **Apple solo admite actualizaciones de pases en APNs de producción**, incluso para pases de prueba. Es una conexión externa real. No se ha enviado. Para ensayarla se necesita autorización específica, un emisor de piloto separado y solo dispositivos de prueba. [Protocolo oficial](https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes).
4. Verificar que el aviso provoca la consulta de cambios y descarga. Registrar únicamente códigos de respuesta y tiempos. Si APNs rechaza la petición, revisar certificado, tema, cabeceras y token. El adaptador limpia registros con 410 y reintenta otros fallos. Un 200 de APNs no demuestra que el teléfono haya actualizado el pase.

## 5. Prueba de aceptación en un iPhone físico

1. Usar Safari, abrir la ficha de prueba desde el origen HTTPS autorizado y completar la activación de un solo uso. Abrir la pestaña Apple Wallet, tocar el distintivo real y confirmar **Añadir**. Si Safari solo guarda un archivo, comprobar MIME, integridad, cadena, apertura desde Descargas y comportamiento del enlace Blob. No dar por aceptada una mera descarga.
2. Abrir Cartera, contrastar el nombre, la foto, el ID y el QR con la ficha. Verificar el QR desde Administración. Comprobar el enlace en detalles y las actualizaciones automáticas. Confirmar el registro de dispositivo.
3. Ejecutar por separado las pruebas de foto, clasificación y categoría de la [matriz común](RIVIERA-ID-WALLET-FASE-1.2.md). Comparar el serial antes y después, sin guardar tokens. Probar desconexión y reconexión, retirada del dispositivo, reinstalación y un segundo dispositivo autorizado.
4. Revocar desde Administración. Validar que el QR anterior deja de aceptarse inmediatamente. Ejecutar la cola y comprobar que el siguiente paquete tiene `voided=true`, sin QR ni retrato. La tarjeta puede seguir visible como inválida. No prometer borrado remoto de archivos ya descargados.
5. Registrar versión de iOS, dispositivo, tiempos, resultado y evidencia redactada. Si falla firma, registro, sincronización o baja, detener el piloto y aplicar el plan de recuperación. No enviar pases ni certificados a validadores externos.
