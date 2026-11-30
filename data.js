export const STRAPI_URL = "https://strapi-production-4f4b.up.railway.app";
export const STRAPI_ENDPOINT = `${STRAPI_URL}/api/soberania-energeticas`;

function pad2(value) {
  return String(value).padStart(2, "0");
}

export function formatIsoDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function monthKeyFromDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

export function parseMonthKey(key) {
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1);
}

export function buildMonthSequence(startDate, endDate, limit = 120) {
  const keys = [];
  const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
  const targetEnd = new Date(endDate.getFullYear(), endDate.getMonth(), 1);
  while (cursor <= targetEnd && keys.length < limit) {
    keys.push(monthKeyFromDate(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return keys;
}

/**
 * Calcula la ventana real de los últimos `months` meses contando hacia atrás
 * desde `referenceDate` (por defecto la fecha real actual).
 */
export function computeRealDateRange(months, referenceDate = new Date()) {
  const count = Math.max(1, Math.min(120, Number(months) || 1));
  const endMonth = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), 1);
  const startMonth = new Date(endMonth.getFullYear(), endMonth.getMonth() - (count - 1), 1);
  const endOfRange = new Date(endMonth.getFullYear(), endMonth.getMonth() + 1, 0);

  return {
    startDateStr: formatIsoDate(startMonth),
    endDateStr: formatIsoDate(endOfRange),
    monthKeys: buildMonthSequence(startMonth, endMonth),
  };
}

export function validateStrapiRecord(item) {
  const dateMatch = typeof item?.fecha === "string"
    ? /^(\d{4})-(\d{2})-(\d{2})/.exec(item.fecha)
    : null;

  if (!dateMatch) {
    throw new Error("Strapi devolvió un registro sin una fecha válida.");
  }

  const recordDate = new Date(`${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}T00:00:00Z`);
  if (Number.isNaN(recordDate.getTime()) || recordDate.toISOString().slice(0, 10) !== dateMatch[0]) {
    throw new Error(`Strapi devolvió una fecha inválida: ${item.fecha}.`);
  }

  const energy = item.energia_ahorrada_kwh == null ? 0 : Number(item.energia_ahorrada_kwh);
  const savings = item.ahorro_pesos == null ? 0 : Number(item.ahorro_pesos);

  if (!Number.isFinite(energy) || !Number.isFinite(savings)) {
    throw new Error(`Strapi devolvió valores inválidos para ${item.fecha}.`);
  }

  return {
    ...item,
    fecha: dateMatch[0],
    monthKey: `${dateMatch[1]}-${dateMatch[2]}`,
    energia_ahorrada_kwh: energy,
    ahorro_pesos: savings,
  };
}

/**
 * Consulta registros en Strapi paginando de a 100 elementos.
 * Cuando se indican `startDate` / `endDate` (YYYY-MM-DD), aplica el filtro
 * directamente en Strapi (`filters[fecha][$gte]` / `filters[fecha][$lte]`).
 */
export async function fetchStrapiRecords({ startDate, endDate } = {}) {
  const pageSize = 100;
  const records = [];
  let pageCount = 1;

  for (let page = 1; page <= pageCount; page += 1) {
    const params = new URLSearchParams({
      "pagination[page]": String(page),
      "pagination[pageSize]": String(pageSize),
      "sort[0]": "fecha:desc",
    });

    if (startDate) params.set("filters[fecha][$gte]", startDate);
    if (endDate) params.set("filters[fecha][$lte]", endDate);

    const response = await fetch(`${STRAPI_ENDPOINT}?${params.toString()}`, {
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Error consultando Strapi: ${response.status}`);
    }

    const result = await response.json();

    if (!Array.isArray(result.data) || !Number.isInteger(result.meta?.pagination?.pageCount)) {
      throw new Error("Strapi devolvió una respuesta de métricas inválida.");
    }

    records.push(...result.data.map(validateStrapiRecord));
    pageCount = result.meta.pagination.pageCount;
  }

  return records;
}

export async function fetchMonthlyMetrics(months = 6) {
  const { startDateStr, endDateStr, monthKeys } = computeRealDateRange(months, new Date());
  const records = await fetchStrapiRecords({ startDate: startDateStr, endDate: endDateStr });

  const periods = [...monthKeys].reverse().map((key) => {
    const date = parseMonthKey(key);
    return {
      key,
      month: date.toLocaleDateString("es-AR", { month: "long" }),
      year: date.getFullYear(),
      energy: 0,
      savings: 0,
    };
  });

  const periodByKey = new Map(periods.map((period) => [period.key, period]));

  records.forEach((item) => {
    const period = periodByKey.get(item.monthKey);
    if (!period) return;
    period.energy += item.energia_ahorrada_kwh;
    period.savings += item.ahorro_pesos;
  });

  return periods;
}

export const energyPoints = [
  {
    name: "Punto Digital",
    image: "./assets/images/punto-digital.webp",
    address: "Avenida Intendente Rubén D. Rivara y 9 de Julio",
    description: "Es un programa de inclusión digital, que ofrece espacios públicos donde la comunidad puede tener acceso a las nuevas tecnologías de información. Espacio libre y gratuito.",
    link: "https://www.instagram.com/puntodigitalalberti/",
  },
  {
    name: "Planta de Residuos Solidos Urbanos",
    image: "./assets/images/residuos-urbanos.webp",
    address: "EcoPlan Alberti",
    description: "Instalación destinada a la gestión y tratamiento de los residuos sólidos urbanos generados en la localidad, con el objetivo de minimizar su impacto ambiental y promover prácticas sostenibles.",
    link: "https://www.instagram.com/ecoplan.alberti/",
  },
  {
    name: "Hospital Municipal Nuestra Señora de La Merced",
    image: "./assets/images/hospital.webp",
    address: "José Inocencio Arias 306-348",
    description: "Centro de salud público que brinda atención médica integral a la comunidad, con servicios que incluyen emergencias, consultas externas y programas de salud preventiva.",
    link: "https://www.instagram.com/municipalidaddealberti/",
  },
  {
    name: "Municipalidad de Alberti",
    image: "./assets/images/municipalidad.webp",
    address: "Leandro N. Alem Y 9 de Julio",
    description: "Edificio municipal, obra del arquitecto Francisco Salamone inaugurado en 1938. La obra es un ejemplo de arquitectura racionalista",
    link: "https://www.instagram.com/municipalidaddealberti/",
  },
  {
    name: "SUM",
    image: "./assets/images/sum.webp",
    address: "Sector Industrial Planificado N°2",
    description: "Edificio municipal, obra del arquitecto Francisco Salamone inaugurado en 1938. La obra es un ejemplo de arquitectura racionalista",
    link: "https://www.instagram.com/municipalidaddealberti/",
  },
];
