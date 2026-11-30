// Short strings for the showcase overlay. Format per slug: [nameEn, nameId, [hotspotId, en, id], ...]. Keep labels under ~42 chars.
const D = {
  edunusa: ['EDUNUSA school platform', 'Platform sekolah EDUNUSA',
    ['sso', 'SSO tower: one login for all modules', 'Menara SSO: satu login semua modul'],
    ['gw', 'Kong gateway routes every request', 'Gerbang Kong mengatur semua permintaan'],
    ['face', 'Face-scan attendance (pilot)', 'Absensi pindai wajah (pilot)']],
  sobatpart: ['SobatPart marketplace', 'Marketplace SobatPart',
    ['wg', 'WireGuard link between two nodes', 'Tautan WireGuard antar dua node'],
    ['shelf', 'Heavy-equipment parts catalogue', 'Katalog suku cadang alat berat'],
    ['gitops', 'GitOps loop: repo to cluster', 'Siklus GitOps: repo ke klaster']],
  'istana-block': ['Istana Block paving', 'Paving Istana Block',
    ['lot', 'Grass-block pavers laid block by block', 'Paving rumput dipasang blok demi blok'],
    ['factory', 'Factory with staff and order app', 'Pabrik dengan aplikasi staf dan pesanan'],
    ['edge', 'Edge delivery on Cloudflare', 'Pengiriman edge lewat Cloudflare']],
  asapify: ['ASAPify peatland watch', 'Pemantau gambut ASAPify',
    ['pin', 'Hot-spot pins on the peatland map', 'Titik panas pada peta gambut'],
    ['sat', 'Satellites scan the tile', 'Satelit memindai area'],
    ['alert', 'Beacon pulses when a scan hits', 'Suar berdenyut saat pindai mengenai']],
  mgmp: ['MGMP PAI Kapuas app', 'Aplikasi MGMP PAI Kapuas',
    ['board', 'Notice board for the teacher group', 'Papan pengumuman kelompok guru'],
    ['phone', 'Attendance on a phone (PWA)', 'Absensi lewat ponsel (PWA)'],
    ['docs', 'Documents and question cards', 'Dokumen dan kartu soal']],
  'zaina-shop': ['Zaina Shop stock and visitors', 'Stok dan pengunjung Zaina Shop',
    ['shelf', 'Shelves with tracked products', 'Rak dengan produk terlacak'],
    ['cam', 'Door camera counts visitors', 'Kamera pintu menghitung pengunjung'],
    ['phone', 'Stock list on the owner phone', 'Daftar stok di ponsel pemilik']],
  dkn: ['DKN clinic platform', 'Platform klinik DKN',
    ['rooms', 'Each tenant lives in its own room', 'Tiap tenant punya ruang sendiri'],
    ['glass', 'Glass walls: tenant isolation', 'Dinding kaca: isolasi tenant'],
    ['pulse', 'Heart-pulse: live clinic data', 'Denyut jantung: data klinik langsung']],
  instrumeta: ['Instrumeta IoT lab', 'Lab IoT Instrumeta',
    ['board', 'Microcontroller board with sensors', 'Papan mikrokontroler dengan sensor'],
    ['led', 'Status LEDs blink with readings', 'LED status berkedip sesuai data'],
    ['web', 'Readings land on a website', 'Data tampil di situs web']],
  'heliyon-research': ['Heliyon river research', 'Riset sungai Heliyon',
    ['layers', 'Sediment layers of the river bed', 'Lapisan sedimen dasar sungai'],
    ['probe', 'Sampling probes', 'Probe pengambilan sampel'],
    ['compass', 'Compass: magnetic signal of sediment', 'Kompas: sinyal magnet sedimen']],
};

const HINT = ['Drag to rotate. Tap a dot for details.', 'Seret untuk memutar. Ketuk titik untuk detail.'];
const SCENE = ['3D scene', 'Adegan 3D'];

export const SHOWCASE_SLUGS = Object.keys(D);

export function getText(slug, lang) {
  const i = lang === 'id' ? 1 : 0;
  const d = D[slug];
  const h = {};
  for (let k = 2; k < d.length; k++) h[d[k][0]] = d[k][1 + i];
  return { name: d[i], hint: HINT[i], scene: SCENE[i], h };
}
