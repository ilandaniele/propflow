# Control de acceso y citofonía digital: investigación

Tickets: **PF-MEJ-15** (control de acceso facial, QR y TAG vehicular) y **PF-MEJ-16** (citofonía digital).
Estado: el QR de acceso está implementado como MVP. El resto es investigación; no se contrató ningún servicio pago.

> Los precios son rangos orientativos en USD de fines de 2026, sin impuestos ni instalación salvo que se indique. Hay que cotizar con proveedores locales en Perú y Chile antes de decidir.

## 1. Qué ya existe en PropFlow

| Pieza | Dónde | Qué hace |
|---|---|---|
| Visitas y palabra clave | `visitor_logs`, `/dashboard/visitors`, `/portal/visitors` (migración 0037) | El residente registra visitas con palabra clave y portería la valida. |
| Autorizados permanentes | `authorized_visitors` | Personas que entran a una unidad sin registro por visita. |
| Portería | `/dashboard/concierge` (migración 0056) | Encomiendas y libro de novedades por turno. |
| **QR de acceso (nuevo)** | `access_entries` (migración 0059), `/portal/access`, `/dashboard/concierge/access` | QR firmado por contrato y registro de ingresos (permitidos y denegados). |

### Diseño del QR (MVP de PF-MEJ-15)

- **Código**: `pfa1_` + base64url(id de contrato, minuto de emisión, HMAC-SHA256 truncado a 128 bits). La firma usa `AUTH_SECRET` e incluye el `org_id`, así que un código de otra organización no valida. No se guarda nada en la base; no se puede adivinar sin el secreto.
- **Vigencia corta**: cada código vence a los 5 minutos y la página del residente se refresca sola cada ~75 segundos. Una captura de pantalla compartida deja de servir enseguida.
- **Revocación automática**: al escanear se consulta el contrato. Solo pasa si `status = 'active'`, `start_date <= hoy` y `end_date` es nulo o `>= hoy` (hora de Lima). Si el contrato termina o se rescinde, el QR deja de valer sin hacer nada más.
- **Escaneo**: el QR contiene la URL `/dashboard/concierge/access?code=…`. El conserje lo escanea con la cámara del teléfono (abre la página con el código precargado) o con un lector USB que "teclea" el texto. Después confirma con un botón; abrir la URL no registra nada por sí solo.
- **Permisos**: verificar requiere `requireStaff('operations', 'write')` (administrador completo o rol operaciones). Ver el registro requiere lectura de operaciones. El residente solo ve su propio QR y sus ingresos.
- **Registro**: cada intento queda en `access_entries` con resultado (`granted`/`denied`), motivo (`invalid_code`, `expired_code`, `contract_not_found`, `contract_inactive`), quién escaneó y cuándo. Si el código es de otra organización no se guarda el id ajeno.

Pendiente o fuera de alcance del MVP:
- No hay rotación manual del secreto por contrato. Para invalidar todos los códigos vigentes hay que rotar `AUTH_SECRET`, que también cierra todas las sesiones. Si hace falta, agregar una columna `access_version` por contrato e incluirla en la firma.
- El conserje no tiene escáner de cámara dentro de la página. Se puede agregar con `BarcodeDetector` (Chrome Android) y un respaldo en JS.
- Solo cubre residentes con contrato. Visitas con QR de un solo uso (invitación) es el paso siguiente natural, reutilizando la misma firma con un id de `visitor_logs`.
- No acciona ninguna puerta: es un registro y una validación visual. La apertura física está en la sección 5.

## 2. Reconocimiento facial

| Opción | Cómo funciona | Pros | Contras | Costo orientativo |
|---|---|---|---|---|
| Terminal facial autónomo (ZKTeco SpeedFace/ProFace, Hikvision MinMoe, Dahua, Suprema) | El equipo guarda las plantillas faciales y acciona el relé de la puerta. PropFlow sincroniza altas y bajas por API o SDK. | La biometría no sale del edificio. Funciona sin internet. Antisuplantación (cámara IR) incluida. | Cada marca tiene su API (ISAPI de Hikvision, ZKBio/PUSH de ZKTeco). Hace falta un puente local o soporte de push en la nube del fabricante. | 250–900 por terminal. Controlador y cerradura aparte. |
| Biometría en la nube (AWS Rekognition, Azure Face) | Una cámara envía la imagen y la nube compara contra la colección. | Sin hardware especial. | Los datos biométricos salen del país. Azure restringe Face a clientes aprobados. Depende de la conexión. Riesgo legal alto. | Centavos por consulta más la cámara. |
| Modelo propio en el borde (Raspberry Pi o Jetson con modelos abiertos) | Igual que el terminal, pero armado a medida. | Control total. | Mantener la antisuplantación y la precisión es caro. No es el foco de PropFlow. | 150–600 de hardware más desarrollo. |

**Recomendación**: si se hace, usar terminales autónomos con plantillas locales. PropFlow solo maneja quién está autorizado (contrato activo) y recibe los eventos de acceso. Nunca guardar fotos ni plantillas faciales en D1 o R2.

## 3. TAG vehicular y lectura de patentes (LPR/ANPR)

| Opción | Cómo funciona | Pros | Contras | Costo orientativo |
|---|---|---|---|---|
| TAG RFID UHF (ISO 18000-6C / EPC Gen2) en el parabrisas | Un lector UHF a 5–10 m lee el TAG y un controlador abre la barrera. | Muy confiable, rápido, no depende de la luz. TAG barato. | Hay que repartir TAGs y darlos de baja. El TAG se puede pasar a otro auto (mitigar con TAG antidesprendimiento). | Lector 300–1.200. TAG 2–10 por unidad. |
| Cámara LPR/ANPR (Hikvision, Dahua, Axis) con reconocimiento en el equipo | La cámara lee la patente y la compara con una lista blanca local o consulta un webhook. | No hay nada que repartir. Sirve también para visitas (patente prerregistrada). | Falla con suciedad, luz o patentes dañadas. La patente es dato personal. | Cámara LPR 400–1.500. |
| LPR en la nube (Plate Recognizer y similares) | Una cámara común envía cuadros a una API. | Fácil de probar. | Costo por consulta, latencia y datos fuera del país. | Planes desde unos 50 al mes. |
| Control remoto o Bluetooth del portón | Lo actual en muchos edificios. | Barato. | Sin registro por persona ni revocación. | 10–30 por control. |

**Recomendación**: TAG UHF para residentes (revocación limpia al terminar el contrato) y LPR con lista blanca como fase posterior para visitas. Agregar en PropFlow una tabla `vehicles` (patente, id de TAG, contrato) y reutilizar `access_entries` con `method = 'tag'` o `'lpr'`.

## 4. Citofonía digital (PF-MEJ-16)

Objetivo: el conserje llama al residente desde la app o por WhatsApp, sin citófono físico, y queda registro de llamadas y aperturas.

| Opción | Cómo funciona | Pros | Contras | Costo orientativo |
|---|---|---|---|---|
| **Botón "Llamar por WhatsApp" (enlace `https://wa.me/<número>`)** | En la ficha de la unidad, portería toca el botón, se abre WhatsApp en el teléfono de portería y llama al residente (voz o video). PropFlow registra que se inició la llamada. | Cero costo e inmediato. Todos usan WhatsApp en Perú y Chile. | PropFlow no sabe si el residente atendió ni qué respondió: el conserje marca el resultado a mano. Requiere el teléfono del residente y su consentimiento. | 0 |
| WhatsApp Business Calling API (Cloud API de Meta) | Llamadas de voz iniciadas por la empresa desde el número de WhatsApp Business del edificio. | Registro automático y número institucional. | Requiere permiso previo del usuario para llamadas iniciadas por la empresa, plantillas y verificación del negocio. Disponibilidad por país a confirmar. Cobro por minuto según Meta. | Por minuto, ver tarifas vigentes de Meta. |
| Llamada dentro de la app (WebRTC) con Cloudflare Realtime (SFU/TURN) o LiveKit | El portal del residente recibe una notificación push y atiende en el navegador o en una PWA. Incluye un botón "Abrir puerta". | Todo dentro de PropFlow: registro exacto de llamadas, quién atendió y aperturas. Video con la cámara de portería. | Hace falta push confiable (Web Push en iOS solo funciona con la PWA instalada). Más desarrollo. | Cloudflare Realtime tiene un tramo gratuito y luego se cobra por GB. LiveKit Cloud tiene un plan gratuito para pruebas. |
| Telefonía (Twilio Voice / SIP con Asterisk o FreeSWITCH) | Portería o un frente de calle llama a un número y se desvía al celular del residente. DTMF "9" abre la puerta. | Funciona con cualquier teléfono, aunque no tenga app ni datos. | Costo por minuto, números locales con requisitos regulatorios, más piezas. | Twilio: número local más minutos. SIP propio: VPS barato más troncal SIP. |
| Videoportero IP SIP (Akuvox, 2N, Hikvision, Dahua) | Frente de calle con cámara que llama por SIP a una app o a PropFlow. | Producto de mercado con relé incluido. | Hardware caro y la integración depende del fabricante. | 300–1.500 por frente de calle. |

**Recomendación por etapas**:
1. **Ya**: botón de WhatsApp (`wa.me`) y botón `tel:` en la ficha de la unidad para portería, más una tabla `intercom_calls` (unidad, canal, iniciada por, resultado elegido a mano: atendió / no atendió / autorizó / rechazó). Sin costo y sin enviar mensajes desde el servidor.
2. **Después**: llamada WebRTC dentro del portal (Cloudflare Realtime, que ya está en el mismo proveedor) con un botón "Autorizar ingreso" que escribe en `access_entries` y, si hay relé, abre la puerta.
3. **Opcional**: WhatsApp Calling API o Twilio solo si los clientes piden número institucional o residentes sin smartphone.

## 5. Integración con hardware (relés de puerta)

PropFlow corre en Cloudflare Workers: no puede hablar con dispositivos de la red local del edificio. Hay dos modelos:

1. **El dispositivo consulta a la nube (recomendado)**: un puente en el edificio (Raspberry Pi, ESP32 o el propio controlador si soporta HTTP push) abre una conexión saliente (WebSocket a un Durable Object, o consultas periódicas) y recibe órdenes de "abrir puerta X". No se abren puertos en el router del edificio.
2. **La nube llama al dispositivo**: relés como Shelly Pro 1 o Plus 1 tienen API en la nube (Shelly Cloud) y API HTTP local. Es simple, pero depende de la nube del fabricante.

| Componente | Ejemplos | Costo orientativo |
|---|---|---|
| Relé con WiFi o Ethernet | Shelly Plus 1 / Pro 1, Sonoff con firmware ESPHome | 15–60 |
| Controlador de acceso Wiegand/OSDP | ZKTeco C3, Hikvision DS-K2600 | 150–500 |
| Cerradura | Electroimán 280 kg o cerradero eléctrico | 40–150 |
| Puente local | Raspberry Pi 5 o ESP32 | 10–120 |

Requisitos de seguridad para abrir puertas desde PropFlow:
- Cada orden de apertura debe estar firmada (HMAC con un secreto por dispositivo), con vencimiento corto y un nonce para que no se pueda reutilizar.
- Cada apertura se registra (quién, cuándo y por qué: QR, llamada o manual).
- Ante una falla, la puerta debe funcionar con llave o pulsador local. La normativa contra incendios exige salida libre: el relé nunca debe bloquear la evacuación.
- Si el puente pierde conexión, puede seguir validando con una lista blanca cacheada que expira.

## 6. Privacidad y marco legal

### Perú: Ley 29733 (Protección de Datos Personales) y su reglamento (DS 016-2024-JUS)
- La biometría (rostro) es un **dato sensible**: requiere consentimiento expreso y por escrito, con una finalidad específica. No se puede condicionar la vivienda a dar la biometría: siempre debe haber una alternativa (QR, TAG o llave).
- Los bancos de datos (registro de accesos, biometría, videovigilancia) se inscriben ante la Autoridad Nacional de Protección de Datos Personales (ANPD).
- La videovigilancia sigue la Directiva de la ANPD sobre tratamiento de datos mediante sistemas de videovigilancia: carteles informativos y plazo de conservación limitado (en general 30 a 60 días salvo incidentes).
- Transferir datos fuera del país (por ejemplo, biometría en la nube de EE. UU.) requiere informar y garantizar un nivel adecuado de protección.
- Medidas de seguridad proporcionales, registro de accesos a los datos y atención de los derechos ARCO.

### Chile: Ley 19.628 y su reforma (Ley 21.719)
- La Ley 21.719 (publicada en diciembre de 2024) reemplaza gran parte de la 19.628, crea la Agencia de Protección de Datos Personales y entra en vigencia 24 meses después de su publicación (diciembre de 2026). Hay que verificar el estado exacto al implementar.
- Los datos biométricos son **datos sensibles**: consentimiento expreso o una base legal específica, evaluación de impacto cuando el tratamiento es de alto riesgo, y deberes de seguridad y de reportar brechas.
- Rigen los principios de finalidad, proporcionalidad, minimización y plazo de conservación. Se aplican multas importantes.

### Aplicado a PropFlow
- **QR (MVP)**: solo trata id de contrato, nombre, unidad y fecha y hora de ingreso. Es lo mínimo necesario. Conviene definir una retención (por ejemplo, 12 meses) y agregarla a la política de privacidad (`/privacidad`).
- **TAG y LPR**: la patente y los movimientos son datos personales. Hay que informar, fijar una retención y dar de baja el TAG al terminar el contrato (se puede reutilizar la misma revocación por contrato del QR).
- **Facial**: plantillas solo en el terminal local, consentimiento explícito con alternativa no biométrica, evaluación de impacto, y nunca enviar biometría a PropFlow ni a la nube.
- **Llamadas**: no grabar audio ni video por defecto. Si se graba, avisar al inicio y fijar una retención corta.

## 7. Niveles de costo (por edificio, orientativo)

| Nivel | Incluye | Inversión inicial | Costo mensual |
|---|---|---|---|
| 0: Software | QR (hecho), botón WhatsApp/`tel:`, registro de llamadas a mano | 0 | 0 |
| 1: Apertura básica | Relé Shelly o controlador más cerradura eléctrica, puente local | 100–400 | 0–5 |
| 2: Vehículos | Lector UHF, TAGs y controlador de barrera, o cámara LPR | 500–2.000 | 0–50 (si LPR en la nube) |
| 3: Videoportero y facial | Frente de calle IP SIP y/o terminal facial por acceso | 600–3.000 por acceso | 0–30 (Realtime/SIP) |

## 8. Plan recomendado por fases

1. **Fase 1 (hecha en este PR)**: QR firmado por contrato, verificación en portería y registro de ingresos.
2. **Fase 2, software, sin costo**: QR de visita de un solo uso emitido por el residente. Botón WhatsApp/`tel:` en portería y tabla `intercom_calls`. Retención del registro y texto en `/privacidad`. Escáner de cámara dentro de la página del conserje.
3. **Fase 3, piloto de hardware en un edificio**: relé y puente local con órdenes de apertura firmadas, conectado a "Acceso permitido". Medir la confiabilidad.
4. **Fase 4, vehículos**: tabla `vehicles`, TAG UHF con revocación por contrato y registro con `method = 'tag'`. LPR para visitas si hay demanda.
5. **Fase 5, citofonía en la app**: llamadas WebRTC (Cloudflare Realtime) con push en la PWA y botón "Autorizar y abrir".
6. **Fase 6, biometría (solo si el cliente la pide)**: terminales faciales con plantillas locales, consentimiento y evaluación de impacto, y sincronización de altas y bajas desde PropFlow.
