# Soberanía Energética — Municipalidad de Alberti

Sitio web estático del programa **Soberanía Energética** de la Municipalidad de Alberti, compuesto por la **landing pública** y un **panel interno oculto** (`/panel-interno/`) conectado en tiempo real a Strapi para auditar métricas y registros históricos.

## Estructura del proyecto

```text
.
├── index.html                  # Landing pública
├── styles.css                  # Estilos de la landing pública
├── main.js                     # Lógica de renderizado y carrusel de la landing
├── data.js                     # Cliente compartido de Strapi y catálogo de puntos energéticos
├── panel-interno/
│   ├── index.html              # Dashboard oculto (noindex, nofollow, sin enlaces públicos)
│   ├── styles.css              # Estilos institucionales del panel interno
│   └── dashboard.js            # Controles de ventana temporal, gráfico Canvas, tabla e inspector JSON
└── assets/
    ├── fonts/                  # Fuentes locales (Lato y Neuton en formato .woff2)
    ├── images/                 # Imágenes y logotipos institucionales
    └── videos/                 # Videos de portada y recursos visuales
```

## Características principales

### Landing pública (`/`)
- Resumen de energía ahorrada (`kWh`) y ahorro económico (`ARS`) de los últimos 6 meses reales.
- Carrusel horizontal con el detalle mensual y estado de actualización automática cada minuto.
- Sección informativa y grilla de los **5 puntos energéticos** definidos en `data.js`:
  - Punto Digital
  - Planta de Residuos Sólidos Urbanos (EcoPlan Alberti)
  - Hospital Municipal Nuestra Señora de La Merced
  - Municipalidad de Alberti
  - SUM (Sector Industrial Planificado N°2)

### Panel interno oculto (`/panel-interno/`)
Ruta pensada para uso interno (sin enlaces desde la landing pública y marcada con `<meta name="robots" content="noindex, nofollow" />`):
- **Ventana temporal configurable**: presets rápidos (`3`, `6`, `12`, `16`, `24` meses o `Todos`) y selector numérico exacto de `1` a `120` meses.
- **Referencia y agrupación**:
  - Referencia por defecto desde la **fecha real actual** (`new Date()`), con opciones `Desde último dato` o `Rango manual`.
  - Agrupación `Mensual`, `Trimestral` o `Anual`.
  - Si no existen registros en Strapi dentro de los últimos *N* meses reales seleccionados, los contadores y gráficos muestran `0`.
- **Filtrado directo en Strapi**: consulta `/api/soberania-energeticas` enviando `filters[fecha][$gte]` y `filters[fecha][$lte]` según la ventana elegida, y trae además el listado completo para auditoría.
- **Visualización y exportación**:
  - 4 tarjetas KPI con conteo animado y gráfico interactivo en `<canvas>` (`kWh`, `$ ARS` o ambos).
  - Tira horizontal por período y auditoría de meses con/sin carga.
  - Tabla completa de todos los registros cargados en Strapi (con búsqueda, ordenamiento por columna y filtro por ventana), inspector de payload JSON copiable y descarga en **CSV**.

## Integración con Strapi

El archivo `data.js` consulta el endpoint configurado en `STRAPI_URL`:

```text
GET https://strapi-production-4f4b.up.railway.app/api/soberania-energeticas
```

Campos utilizados por registro:
- `id` y `documentId`
- `fecha` (`YYYY-MM-DD`)
- `energia_ahorrada_kwh` (numérico)
- `ahorro_pesos` (numérico en ARS)
- `createdAt`, `updatedAt`, `publishedAt`

## Ejecución local

Al utilizar módulos ES (`<script type="module">`), el proyecto debe servirse mediante un servidor HTTP local (no abrir `index.html` directamente con `file://`):

```bash
# Opción 1: Python
python -m http.server 8080

# Opción 2: Node / npx
npx serve .
```

Luego abrir en el navegador:
- Landing pública: `http://localhost:8080/`
- Panel interno oculto: `http://localhost:8080/panel-interno/`

## Despliegue

Es un sitio estático sin paso de compilación (*build*), listo para publicar en **Vercel**, **Netlify** o **GitHub Pages** apuntando a la raíz del repositorio.
