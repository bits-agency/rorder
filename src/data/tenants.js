// Tenant (restaurant) seed data. In production each tenant row, its menu and its
// staff live in the database, scoped by tenant id. This file is the mock source.

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DAY_LABELS = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
export const week = (open, close) => Object.fromEntries(DAYS.map((d) => [d, { open, close, closed: false }]));

const img = (id, w = 800) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=80`;

// PLACEHOLDER DATA: AFNAH's real name, address, phones, hours, fees, menu and prices must
// be supplied by the restaurant before launch. Nothing below is verified.
const RAW_TENANTS = [
  {
    id: 't-afnah',
    slug: 'afnah-dutse',
    code: 'AFN',
    name: 'AFNAH Restaurant',
    city: 'Dutse, Jigawa',
    tagline: 'Contemporary Nigerian dining, artisan grills & fast delivery',
    cuisines: ['Nigerian', 'Grills', 'Pizza'],
    brandColor: '#f97316',
    heroImage: img('photo-1544025162-d76694265947', 1400),
    heroHeadline: 'Fire-grilled. Freshly made. Delivered across Dutse.',
    address: 'Kiyawa Road, Commercial District, Dutse, Jigawa State',
    phone: '+234 803 294 1100',
    whatsapp: '2348032941100',
    hours: week('11:30', '23:00'),
    acceptingOrders: true,
    acceptWindowMin: 10,
    bank: { bankName: '', accountName: '', accountNumber: '' },
    deliveryFee: 1500,
    vatRate: 0.075,
    minOrder: 3000,
    etaDelivery: 30,
    etaPickup: 15,
    plan: 'enterprise',
    riders: [
      { id: 'r-afn-1', name: 'Musa Ibrahim', phone: '+234 802 334 9911', active: true },
      { id: 'r-afn-2', name: 'Sani Abubakar', phone: '+234 803 000 1002', active: true },
    ],
    categories: [
      { id: 'grills', name: 'Suya & Grills' },
      { id: 'nigerian', name: 'Nigerian Classics' },
      { id: 'starters', name: 'Small Chops' },
      { id: 'pizza', name: 'Wood-Fired Pizza' },
      { id: 'drinks', name: 'Drinks' },
      { id: 'desserts', name: 'Desserts' },
    ],
  },
  {
    id: 't-mamaput',
    slug: 'mama-put-kitchen',
    code: 'MPK',
    name: 'Mama Put Kitchen',
    city: 'Wuse II, Abuja',
    tagline: 'Home-style soups, swallow and rice, just like mama makes',
    cuisines: ['Nigerian', 'Home-style'],
    brandColor: '#16a34a',
    heroImage: img('photo-1546069901-ba9599a7e63c', 1400),
    heroHeadline: 'Proper soups and swallow, hot at your door.',
    address: '12 Aminu Kano Crescent, Wuse II, Abuja',
    phone: '+234 809 555 0101',
    whatsapp: '2348095550101',
    hours: week('10:00', '22:00'),
    acceptingOrders: true,
    acceptWindowMin: 10,
    bank: { bankName: '', accountName: '', accountNumber: '' },
    deliveryFee: 1200,
    vatRate: 0.075,
    minOrder: 2500,
    etaDelivery: 35,
    etaPickup: 20,
    riders: [
      { id: 'r-mpk-1', name: 'Ifeanyi Obi', phone: '+234 803 000 2001', active: true },
    ],
    categories: [
      { id: 'soups', name: 'Soups & Swallow' },
      { id: 'rice', name: 'Rice Dishes' },
      { id: 'drinks', name: 'Drinks' },
    ],
  },
  {
    id: 't-slice',
    slug: 'slice-republic',
    code: 'SLR',
    name: 'Slice Republic',
    city: 'Nassarawa GRA, Kano',
    tagline: 'Sourdough pizza and desserts, baked to order',
    cuisines: ['Pizza', 'Desserts'],
    brandColor: '#dc2626',
    heroImage: img('photo-1534308983496-4fabb1a015ee', 1400),
    heroHeadline: 'Slow-fermented dough. Fast delivery.',
    address: '5 Gwarzo Road, Nassarawa GRA, Kano',
    phone: '+234 806 777 2020',
    whatsapp: '2348067772020',
    hours: week('12:00', '23:00'),
    acceptingOrders: true,
    acceptWindowMin: 10,
    bank: { bankName: '', accountName: '', accountNumber: '' },
    deliveryFee: 1800,
    vatRate: 0.075,
    minOrder: 4000,
    etaDelivery: 40,
    etaPickup: 20,
    riders: [
      { id: 'r-slr-1', name: 'Aliyu Garba', phone: '+234 803 000 3001', active: true },
    ],
    categories: [
      { id: 'pizza', name: 'Pizza' },
      { id: 'desserts', name: 'Desserts' },
      { id: 'drinks', name: 'Drinks' },
    ],
  },
];


const ZONES = {
  't-afnah': [
    { id: 'z-afn-1', name: 'Dutse central', fee: 1500 },
    { id: 'z-afn-2', name: 'GRA and Government House', fee: 2000 },
    { id: 'z-afn-3', name: 'FUD and Takur', fee: 2500 },
  ],
  't-mamaput': [
    { id: 'z-mpk-1', name: 'Wuse II', fee: 1200 },
    { id: 'z-mpk-2', name: 'Maitama', fee: 2000 },
  ],
  't-slice': [
    { id: 'z-slr-1', name: 'Nassarawa GRA', fee: 1800 },
    { id: 'z-slr-2', name: 'Sabon Gari', fee: 2500 },
  ],
};

// Fields every tenant must have; real tenants get the same defaults when created.
export const TENANT_DEFAULTS = {
  logo: '',
  status: 'active', // active | suspended
  kycStatus: 'verified',
  closedOn: '', // 'YYYY-MM-DD' to close for one specific day without touching the schedule
  codCap: 0, // largest cash order allowed, in naira (0 = no limit)
  blockedPhones: [],
  zones: [],
};

export const TENANTS = RAW_TENANTS.map((t) => ({
  ...TENANT_DEFAULTS,
  createdAt: '2026-10-01T09:00:00.000Z',
  trialEndsAt: '2026-12-31T23:59:59.000Z',
  ...t,
  zones: ZONES[t.id] ?? [],
}));

const item = (tenantId, id, categoryId, name, description, price, prepTime, photo, extra = {}) => ({
  id: `${tenantId}:${id}`,
  tenantId,
  categoryId,
  name,
  description,
  price,
  prepTime,
  image: img(photo),
  isAvailable: true,
  isFeatured: false,
  tags: [],
  modifierGroups: [],
  ...extra,
});

export const MENU_ITEMS = [
  // ── AFNAH ────────────────────────────────────────────────
  item('t-afnah', 'ribeye', 'grills', 'Suya-Crusted Prime Ribeye',
    'Char-grilled aged ribeye crusted with roasted yaji, charred peppers, sweet potato wedges and spiced chimichurri.',
    38500, '20–25 min', 'photo-1544025162-d76694265947', {
      isFeatured: true, tags: ['Chef pick', 'Spicy'],
      modifierGroups: [
        { id: 'temp', name: 'Meat temperature', required: true, options: [
          { name: 'Medium rare', price: 0 }, { name: 'Medium', price: 0 }, { name: 'Well done', price: 0 }] },
        { id: 'sides', name: 'Add a side', required: false, options: [
          { name: 'Golden plantain (dodo)', price: 2000 }, { name: 'Jollof rice portion', price: 2500 }, { name: 'French fries', price: 2000 }] },
      ],
    }),
  item('t-afnah', 'croaker', 'grills', 'Whole Grilled Croaker Fish',
    'Jumbo croaker marinated in scotch bonnet, ginger and garlic, wood-charred, with fried yam and spicy tomato dip.',
    26000, '25–30 min', 'photo-1519708227418-c8fd9a32b7a2', {
      isFeatured: true, tags: ['Gluten-free'],
      modifierGroups: [
        { id: 'heat', name: 'Pepper heat', required: true, options: [
          { name: 'Moderate', price: 0 }, { name: 'Extra spicy', price: 0 }] },
        { id: 'carb', name: 'Side option', required: false, options: [
          { name: 'Fried yam chips', price: 1500 }, { name: 'Golden plantain (dodo)', price: 2000 }] },
      ],
    }),
  item('t-afnah', 'jollof', 'nigerian', 'Smoked Jollof with Asun & Plantain',
    'Firewood-smoked long-grain jollof in a tomato-habanero reduction, with peppered goat meat (asun) and sweet dodo.',
    13500, '12–15 min', 'photo-1596040033229-a9821ebd058d', {
      isFeatured: true, tags: ['Signature', 'Spicy'],
      modifierGroups: [
        { id: 'protein', name: 'Protein', required: true, options: [
          { name: 'Peppered goat (asun)', price: 0 }, { name: 'Fried chicken', price: 0 }, { name: 'Braised beef', price: 0 }] },
        { id: 'extra', name: 'Extras', required: false, options: [
          { name: 'Extra asun portion', price: 4000 }, { name: 'Moin-moin elewe', price: 2000 }] },
      ],
    }),
  item('t-afnah', 'okra', 'nigerian', 'Seafood Okra & Pounded Yam',
    'Prawn, calamari, white fish and crab simmered in uziza and ogbono okra broth, with velvety pounded yam.',
    24000, '18–22 min', 'photo-1546069901-ba9599a7e63c', {
      tags: ['Gluten-free'],
      modifierGroups: [
        { id: 'swallow', name: 'Swallow', required: true, options: [
          { name: 'Pounded yam', price: 0 }, { name: 'Fine wheat', price: 0 }, { name: 'Semovita', price: 0 }] },
      ],
    }),
  item('t-afnah', 'smallchops', 'starters', 'Grand Small Chops Platter',
    'Beef samosas, vegetable spring rolls, peppered gizzard and fluffy puff-puff.',
    9500, '10–12 min', 'photo-1541529086526-db283c563270', {
      tags: ['Sharing'],
      modifierGroups: [
        { id: 'dip', name: 'Dip', required: false, options: [
          { name: 'Sweet chili dip', price: 500 }, { name: 'Spicy suya mayo', price: 800 }] },
      ],
    }),
  item('t-afnah', 'suyapizza', 'pizza', 'Wood-Fired Suya Pizza',
    '72-hour sourdough, San Marzano base, mozzarella, sliced beef suya, red onion, habanero and coriander.',
    15500, '12–15 min', 'photo-1534308983496-4fabb1a015ee', {
      isFeatured: true, tags: ['Spicy', 'Chef pick'],
      modifierGroups: [
        { id: 'crust', name: 'Crust', required: true, options: [
          { name: 'Thin & crispy', price: 0 }, { name: 'Neapolitan puffy', price: 0 }] },
        { id: 'top', name: 'Extra toppings', required: false, options: [
          { name: 'Double mozzarella', price: 2500 }, { name: 'Extra suya beef', price: 3000 }] },
      ],
    }),
  item('t-afnah', 'chapman', 'drinks', 'Classic Nigerian Chapman',
    'Fanta, Sprite, Angostura bitters, grenadine, cucumber and citrus over ice with fresh mint.',
    4500, '3–5 min', 'photo-1514362545857-3bc16c4c7d1b', { tags: ['Signature'] }),
  item('t-afnah', 'zobo', 'drinks', 'Hibiscus Zobo & Ginger Spritzer',
    'Slow-infused hibiscus, cold-pressed ginger, clove, pineapple reduction and sparkling citrus.',
    3500, '3–5 min', 'photo-1551024709-8f23befc6f87', { tags: ['Gluten-free'] }),
  item('t-afnah', 'lava', 'desserts', 'Warm Chocolate Lava Cake',
    'Molten dark chocolate centre with vanilla bean ice cream and wild berry coulis.',
    7500, '8–10 min', 'photo-1571877227200-a0d98ea607e9', { tags: ['Vegetarian'] }),

  // ── Mama Put Kitchen ─────────────────────────────────────
  item('t-mamaput', 'egusi', 'soups', 'Egusi Soup & Pounded Yam',
    'Rich melon-seed soup with assorted meat, stockfish and bitter leaf, with smooth pounded yam.',
    7500, '15–20 min', 'photo-1546069901-ba9599a7e63c', {
      isFeatured: true, tags: ['House favourite'],
      modifierGroups: [
        { id: 'swallow', name: 'Swallow', required: true, options: [
          { name: 'Pounded yam', price: 0 }, { name: 'Eba', price: 0 }, { name: 'Amala', price: 0 }] },
        { id: 'meat', name: 'Extra meat', required: false, options: [
          { name: 'Extra beef', price: 1000 }, { name: 'Goat meat', price: 1500 }] },
      ],
    }),
  item('t-mamaput', 'jollof', 'rice', 'Party Jollof & Fried Chicken',
    'Smoky party-style jollof rice with crispy fried chicken and coleslaw.',
    6500, '12–15 min', 'photo-1596040033229-a9821ebd058d', {
      isFeatured: true, tags: ['Spicy'],
      modifierGroups: [
        { id: 'side', name: 'Side', required: false, options: [
          { name: 'Fried plantain', price: 800 }, { name: 'Moin-moin', price: 1000 }] },
      ],
    }),
  item('t-mamaput', 'friedrice', 'rice', 'Special Fried Rice',
    'Vegetable fried rice with prawns and grilled chicken strips.',
    7000, '12–15 min', 'photo-1519708227418-c8fd9a32b7a2', {}),
  item('t-mamaput', 'zobo', 'drinks', 'Chilled Zobo',
    'Hibiscus drink brewed with ginger and cloves, served cold.',
    1500, '2 min', 'photo-1551024709-8f23befc6f87', {}),

  // ── Slice Republic ───────────────────────────────────────
  item('t-slice', 'margherita', 'pizza', 'Classic Margherita',
    'Sourdough, San Marzano tomato, fior di latte and fresh basil.',
    9500, '12–15 min', 'photo-1534308983496-4fabb1a015ee', {
      isFeatured: true,
      modifierGroups: [
        { id: 'size', name: 'Size', required: true, options: [
          { name: '10 inch', price: 0 }, { name: '14 inch', price: 4000 }] },
      ],
    }),
  item('t-slice', 'pepperoni', 'pizza', 'Spicy Pepperoni',
    'Double pepperoni, chili honey drizzle and mozzarella.',
    12500, '12–15 min', 'photo-1534308983496-4fabb1a015ee', {
      isFeatured: true, tags: ['Spicy'],
      modifierGroups: [
        { id: 'size', name: 'Size', required: true, options: [
          { name: '10 inch', price: 0 }, { name: '14 inch', price: 4500 }] },
      ],
    }),
  item('t-slice', 'lava', 'desserts', 'Chocolate Lava Cake',
    'Warm molten cake with vanilla ice cream.',
    6000, '8–10 min', 'photo-1571877227200-a0d98ea607e9', {}),
  item('t-slice', 'chapman', 'drinks', 'Chapman',
    'Classic Nigerian Chapman over ice.',
    3500, '3 min', 'photo-1514362545857-3bc16c4c7d1b', {}),
];

// DEMO ONLY: plain-text accounts for the mock login screen. Real auth (hashed
// credentials, tenant membership table, row-level security) replaces this.
export const DEMO_STAFF = [
  { id: 'u-afn', name: 'Mallam Babangida', email: 'owner@afnah.ng', password: 'afnah-demo', role: 'owner', tenantId: 't-afnah', active: true },
  { id: 'u-afn-k', name: 'AFNAH Kitchen', email: 'kitchen@afnah.ng', password: 'afnah-kitchen', role: 'kitchen', tenantId: 't-afnah', active: true },
  { id: 'u-mpk', name: 'Ngozi Eze', email: 'manager@mamaput.ng', password: 'mamaput-demo', role: 'manager', tenantId: 't-mamaput', active: true },
  { id: 'u-slr', name: 'Hauwa Sani', email: 'manager@slice.ng', password: 'slice-demo', role: 'manager', tenantId: 't-slice', active: true },
  { id: 'u-plat', name: 'Platform Admin', email: 'admin@rorder.io', password: 'rorder-demo', role: 'platform_admin', tenantId: null, active: true },
  { id: 'u-plat-super', name: 'Bamidele Ibrahim (MD)', email: 'superadmin@rorder.demo', password: 'demo-super-password', role: 'super_admin', tenantId: null, active: true },
  { id: 'u-plat-ops', name: 'BAMIETECH Onboarding', email: 'onboarding@bamietech.ng', password: 'bamie-onboard', role: 'operations_onboarding', tenantId: null, active: true },
  { id: 'u-plat-sup', name: 'BAMIETECH Support', email: 'support@bamietech.ng', password: 'bamie-support', role: 'support_agent', tenantId: null, active: true },
];

const mins = (n) => Date.now() - n * 60 * 1000;
const ev = (status, ago, note, by = 'system') => ({ kind: 'status', status, at: mins(ago), note, by });

export const SEED_ORDERS = [
  {
    id: 'AFN-1041', token: 'demo-afn-1041', tenantId: 't-afnah',
    customer: { name: 'Alhaji Aminu Garba', phone: '+234 803 294 1100' },
    orderType: 'delivery', address: 'Plot 14, GRA, Dutse', landmark: 'Behind Emir Palace Gate',
    payment: { method: 'cash', status: 'unpaid' },
    status: 'out_for_delivery', etaMinutes: 12, createdAt: mins(28),
    delivery: { token: 'demo-rider-afn-1041', riderId: 'r-afn-1', riderName: 'Musa Ibrahim', riderPhone: '+234 802 334 9911', status: 'assigned' },
    history: [
      ev('placed', 28, 'Order placed', 'customer'),
      ev('preparing', 25, 'Restaurant accepted the order', 'staff'),
      ev('ready', 8, 'Order is ready', 'staff'),
      ev('out_for_delivery', 1, 'Dispatched with Musa Ibrahim', 'staff'),
    ],
    items: [
      { name: 'Suya-Crusted Prime Ribeye', qty: 1, modifiers: ['Medium', 'Golden plantain (dodo)'], unitPrice: 40500 },
      { name: 'Classic Nigerian Chapman', qty: 2, modifiers: [], unitPrice: 4500 },
    ],
    note: 'Please call at the security gate.',
    subtotal: 49500, vat: 3713, deliveryFee: 1500, total: 54713,
  },
  {
    id: 'AFN-1042', token: 'demo-afn-1042', tenantId: 't-afnah',
    customer: { name: 'Hajiya Zainab Bello', phone: '+234 814 550 2211' },
    orderType: 'delivery', address: 'Kiyawa Road Commercial Plaza, Suite 4B', landmark: 'Opposite Access Bank',
    payment: { method: 'transfer', status: 'paid' },
    status: 'preparing', etaMinutes: 24, createdAt: mins(10),
    delivery: null,
    history: [
      ev('placed', 10, 'Order placed', 'customer'),
      ev('preparing', 7, 'Restaurant accepted the order', 'staff'),
    ],
    items: [
      { name: 'Whole Grilled Croaker Fish', qty: 1, modifiers: ['Extra spicy', 'Fried yam chips'], unitPrice: 27500 },
      { name: 'Hibiscus Zobo & Ginger Spritzer', qty: 2, modifiers: [], unitPrice: 3500 },
    ],
    note: 'Extra lime wedges please.',
    subtotal: 34500, vat: 2588, deliveryFee: 1500, total: 38588,
  },
  {
    id: 'AFN-1043', token: 'demo-afn-1043', tenantId: 't-afnah',
    customer: { name: 'Engr. Bello Mohammed', phone: '+234 809 112 3344' },
    orderType: 'delivery', address: 'FUD Staff Quarters, Block C', landmark: 'Faculty of Engineering Road',
    payment: { method: 'cash', status: 'unpaid' },
    status: 'placed', etaMinutes: 35, createdAt: mins(2),
    delivery: null,
    history: [ev('placed', 2, 'Order placed', 'customer')],
    items: [
      { name: 'Smoked Jollof with Asun & Plantain', qty: 2, modifiers: ['Peppered goat (asun)'], unitPrice: 13500 },
      { name: 'Grand Small Chops Platter', qty: 1, modifiers: ['Spicy suya mayo'], unitPrice: 10300 },
    ],
    note: 'Pack pepper sauce separately.',
    subtotal: 37300, vat: 2798, deliveryFee: 1500, total: 41598,
  },
  {
    id: 'MPK-2001', token: 'demo-mpk-2001', tenantId: 't-mamaput',
    customer: { name: 'Chidi Okafor', phone: '+234 805 111 2233' },
    orderType: 'pickup', address: '', landmark: '',
    payment: { method: 'cash', status: 'unpaid' },
    status: 'placed', etaMinutes: 20, createdAt: mins(4),
    delivery: null,
    history: [ev('placed', 4, 'Order placed', 'customer')],
    items: [{ name: 'Egusi Soup & Pounded Yam', qty: 2, modifiers: ['Pounded yam'], unitPrice: 7500 }],
    note: '',
    subtotal: 15000, vat: 1125, deliveryFee: 0, total: 16125,
  },
];
