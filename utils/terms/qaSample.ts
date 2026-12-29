/** Long Spanish sample used only by the local terms QA harness. Never written to production. */
export const TERMS_QA_SPANISH_SAMPLE = `# Términos y condiciones de TUFIX

Bienvenido a **TUFIX**. Este texto de ejemplo sirve para revisar títulos, listas, negritas, *cursivas* y enlaces en el editor local. No reemplaza los términos publicados.

---

## 1. Aceptación

Al crear una cuenta o usar la aplicación, aceptas estos términos. Si no estás de acuerdo, no uses el servicio. Puedes leer más en [el sitio de TUFIX](https://tufix.vercel.app).

> Estos términos de ejemplo no sustituyen el texto publicado.

## 2. Cuentas

Para usar la mayoría de las funciones necesitas registrarte. Te comprometes a:

- Dar datos verdaderos, actuales y completos
  - Nombre y correo vigentes
  - Teléfono de contacto
- Mantener tu correo y teléfono al día
- No compartir tu acceso con otra persona
- Avisarnos si ves un uso no autorizado

Los trabajadores también deben completar la verificación de identidad antes de ofrecer servicios.

### 2.1 Verificación

#### Documentos

La revisión puede pedir una foto del documento y una selfie.

## 3. Servicios y pagos

TUFIX conecta a personas que buscan un servicio con prestadores independientes. **No somos parte** del acuerdo entre cliente y trabajador. El texto puede combinar ***negrita y cursiva***.

3. El cliente pide un trabajo y recibe un presupuesto
4. El pago queda retenido hasta que el cliente aprueba el trabajo
5. TUFIX cobra una comisión de plataforma sobre cada transacción
6. Si hay un desacuerdo, cualquiera de las partes puede abrir una disputa

1.1. Las cláusulas numeradas como 1.1 se leen como texto, no como una lista nueva.

Los pagos en Bolivia pueden usar el QR central de cobro. Conserva el comprobante hasta que el pago figure como verificado.

## 4. Conducta

No está permitido:

- Publicar contenido ilegal, ofensivo o engañoso
- Pedir pagos fuera de la plataforma para evitar la comisión
- Hostigar a otra persona en el chat
- Usar la app para spam o estafas

Si detectamos un incumplimiento, podemos suspender la cuenta.

## 5. Privacidad y contacto

Usamos los datos de la cuenta para operar el marketplace, procesar pagos y atender soporte. No vendemos tu información personal.

Consultas: [soporte TUFIX](mailto:soporte@tufix.example)

## 6. Cambios

Podemos actualizar estos términos. La versión vigente es la que se muestra al registrarse. El historial del panel de administración guarda cada publicación anterior.

Última revisión de ejemplo: diciembre 2026.
`;

export const TERMS_QA_PLAIN_LIVE = `Welcome to TUFIX!

These are the default terms and services. An administrator can edit this content from the Admin Dashboard.

1. Introduction
By using our application, you agree to be bound by these Terms of Service. Please read them carefully.

2. Services
Our platform connects users seeking services with independent professional service providers. We are not a party to the service agreements between users and providers.
`;

export function buildLongTermsSample(minChars = 60000): string {
  const section = `${TERMS_QA_SPANISH_SAMPLE}\n\n`;
  let text = '';
  while (text.length < minChars) text += section;
  return text;
}
