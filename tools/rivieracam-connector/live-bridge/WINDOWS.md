# Riviera Cam live-bridge en Windows (otros clubes)

## 1. Binarios

- [go2rtc](https://github.com/AlexxIT/go2rtc/releases) → `C:\rivieracam\bin\go2rtc.exe`
- [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/installation/) → `C:\rivieracam\bin\cloudflared.exe`

## 2. Config (sin subir a git)

Copia `go2rtc.yaml.example` a `C:\rivieracam\secrets\go2rtc.yaml` y pon el **substream**:

```yaml
streams:
  clubslug_ch0:
    - rtsp://USER:PASS@192.168.x.x:554/h264Preview_01_sub
```

Configura el túnel con hostname `live.rivieraopen.com` (o un subdominio por club si aplica) apuntando a `http://127.0.0.1:1984`.

## 3. Servicio automático

Opción A — NSSM:

```bat
nssm install RivieraCamGo2rtc "C:\rivieracam\bin\go2rtc.exe" "-config" "C:\rivieracam\secrets\go2rtc.yaml"
nssm install RivieraCamTunnel "C:\rivieracam\bin\cloudflared.exe" "tunnel" "--config" "C:\Users\Club\.cloudflared\config.yml" "run"
nssm start RivieraCamGo2rtc
nssm start RivieraCamTunnel
```

Opción B — Task Scheduler al inicio de sesión, ejecutando un `.bat` que lance ambos procesos.

## 4. Convivencia con warm R2

El conector/hub puede seguir grabando el **main** 4K hacia R2. Este bridge solo usa el **sub**. No abras el puerto 554 al internet.
