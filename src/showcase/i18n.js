// Short strings for the showcase overlay. Format per slug: [nameEn, nameId, [hotspotId, en, id], ...]. Keep labels under ~42 chars.
const D = {
  edunusa: ['EDUNUSA school platform', 'Platform sekolah EDUNUSA',
    ['sso', 'SSO hub: one login for every module', 'Portal SSO: satu login semua modul'],
    ['gw', 'Kong gateway routes each service', 'Gateway Kong mengarahkan tiap layanan'],
    ['face', 'Face-scan attendance pilot', 'Pilot absensi pindai wajah']],
  sobatpart: ['SobatPart marketplace', 'Marketplace SobatPart',
    ['wg', 'WireGuard mesh between both nodes', 'Jalur WireGuard antar dua node'],
    ['shelf', 'Heavy-equipment parts catalog', 'Katalog suku cadang alat berat'],
    ['gitops', 'Argo CD GitOps deploy loop', 'Alur deploy GitOps via Argo CD']],
  'istana-block': ['Istana Block paving', 'Paving Istana Block',
    ['lot', 'Grass-block pavers laid on the lot', 'Pola grass-block tersusun di lahan'],
    ['factory', 'Factory ops & delivery app', 'Aplikasi operasional & pengiriman'],
    ['edge', 'Edge delivery on Cloudflare', 'Tayang cepat lewat Cloudflare']],
  asapify: ['ASAPify peatland watch', 'Pemantau gambut ASAPify',
    ['pin', 'Peatland hot-spot markers', 'Titik panas di peta lahan gambut'],
    ['sat', 'Weather satellites scan every 10 min', 'Satelit cuaca memindai tiap 10 menit'],
    ['alert', 'Alert beacon lights up on hit', 'Sinyal alert menyala saat terdeteksi']],
  mgmp: ['MGMP PAI Kapuas app', 'Aplikasi MGMP PAI Kapuas',
    ['board', 'Forum dashboard & updates', 'Dasbor dan info forum guru'],
    ['phone', 'Mobile-first PWA attendance', 'Absensi langsung dari HP (PWA)'],
    ['docs', 'Shared docs & question bank', 'Arsip dokumen dan bank soal']],
  'zaina-shop': ['Zaina Shop POS & monitor', 'Kasir & monitor Zaina Shop',
    ['shelf', 'Multi-unit stock shelves', 'Stok barang lintas satuan'],
    ['cam', 'Door camera counts foot traffic', 'Kamera pintu menghitung pengunjung'],
    ['phone', 'Phone-first register & stock', 'Kasir dan stok dari HP pemilik']],
  dkn: ['DKN clinic SaaS', 'SaaS klinik DKN',
    ['rooms', 'Each clinic gets its own space', 'Tiap klinik punya ruang sendiri'],
    ['glass', 'Row-level tenant isolation', 'Isolasi data ketat antar klinik'],
    ['pulse', 'Live patient & clinic records', 'Rekam medis dan operasional klinik']],
  instrumeta: ['Instrumeta IoT studio', 'Studio IoT Instrumeta',
    ['board', 'Sensor & microcontroller board', 'Papan mikrokontroler dan sensor'],
    ['led', 'Live status LEDs on the rig', 'Lampu status sesuai bacaan sensor'],
    ['web', 'Web presence kept online via SRE', 'Website dijaga stabil lewat pipeline SRE']],
  'heliyon-research': ['Heliyon river study', 'Riset sungai Heliyon',
    ['layers', 'Riverbed sediment layers', 'Lapisan sedimen dasar sungai'],
    ['probe', 'Field sampling probes', 'Alat pengambilan sampel lapangan'],
    ['compass', 'Magnetic susceptibility signal', 'Sinyal magnetik sampel sedimen']],
};

const HINT = ['Drag to rotate · Tap a dot to inspect', 'Geser untuk putar · Ketuk titik untuk info'];
const SCENE = ['3D scene', 'Miniatur 3D'];

export const SHOWCASE_SLUGS = Object.keys(D);

export function getText(slug, lang) {
  const i = lang === 'id' ? 1 : 0;
  const d = D[slug];
  const h = {};
  for (let k = 2; k < d.length; k++) h[d[k][0]] = d[k][1 + i];
  return { name: d[i], hint: HINT[i], scene: SCENE[i], h };
}
