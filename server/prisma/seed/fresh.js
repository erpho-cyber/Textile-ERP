/**
 * ===========================================================================
 *  SHEKHAWATI IMPEX ERP - FRESH START
 * ===========================================================================
 *
 *  Clears every document and every record master, and loads a small, clean set
 *  of masters built around ONE demo buyer - Demo Retail - with a vendor for
 *  every job its orders need and staff in every department.
 *
 *  Unlike `npm run db:seed` it KEEPS what the office has configured:
 *    users, their roles and sessions, the RBAC catalogue, excess rules,
 *    tolerance and shrinkage rules, the dropdown lists, the document number
 *    formats and the assistant's uploaded documents.
 *
 *  The masters are created through the same services the screens call, so
 *  every dropdown value is checked against the live lists and every code comes
 *  from its sequence. Destructive and re-runnable: `npm run db:fresh`.
 * ===========================================================================
 */

import dotenv from 'dotenv';

import prisma from '../../src/config/prisma.js';
import * as buyerService from '../../src/services/buyer.service.js';
import * as vendorService from '../../src/services/vendor.service.js';
import * as employeeService from '../../src/services/employee.service.js';
import * as styleService from '../../src/services/style.service.js';
import {
  createBuyerSchema,
  createVendorSchema,
  createEmployeeSchema,
  createStyleSchema,
} from '../../src/validators/master.validator.js';

dotenv.config();

function log(step) {
  process.stdout.write(`  - ${step}\n`);
}

/** Configuration the office owns. Never emptied by this script. */
const KEEP = [
  '_prisma_migrations',
  'users',
  'user_roles',
  'user_sessions',
  'roles',
  'permissions',
  'role_permissions',
  'excess_rules',
  'tolerance_rules',
  'shrinkage_rules',
  'master_lists',
  'master_list_values',
  'document_sequences',
  'assistant_documents',
  'assistant_chunks',
];

/**
 * Kept tables point at these two (users -> employees, shrinkage_rules ->
 * vendors), so TRUNCATE would refuse them, or with CASCADE empty the kept
 * table too. They are deleted row by row once the links are cleared.
 */
const DELETE_AFTER = ['employees', 'vendors'];

// ---------------------------------------------------------------------------
//  0. WIPE
// ---------------------------------------------------------------------------
async function wipe() {
  // Which person each login is, by name, so the link survives the rebuild.
  const linked = await prisma.user.findMany({
    where: { employeeId: { not: null } },
    select: { id: true, username: true, employee: { select: { empName: true } } },
  });

  const tables = (
    await prisma.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
  )
    .map((r) => r.tablename)
    .filter((t) => !KEEP.includes(t) && !DELETE_AFTER.includes(t));

  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`UPDATE users SET employee_id = NULL WHERE employee_id IS NOT NULL`;
      await tx.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t}"`).join(', ')}`);
      for (const t of DELETE_AFTER) await tx.$executeRawUnsafe(`DELETE FROM "${t}"`);

      // Colors the automated tests added and never took out again.
      await tx.$executeRaw`
        DELETE FROM master_list_values v USING master_lists l
         WHERE v.list_id = l.id AND l.code = 'ColorCode' AND v.value LIKE 'Test Teal %'`;

      // Every series starts again at 1. A vendor's PO series is made with the
      // vendor, so the old vendors' series go with them.
      await tx.$executeRaw`DELETE FROM document_sequences WHERE document_type = 'PURCHASE_ORDER' AND scope_key <> ''`;
      await tx.$executeRaw`UPDATE document_sequences SET next_number = 1, updated_at = NOW()`;
    },
    { timeout: 120_000 },
  );
  log(`cleared ${tables.length + DELETE_AFTER.length} tables; kept ${KEEP.length}`);
  return linked.map((u) => ({ id: u.id, username: u.username, empName: u.employee.empName }));
}

// ---------------------------------------------------------------------------
//  1. BUYERS - Demo Retail first; it is the one every style belongs to
// ---------------------------------------------------------------------------
const BUYERS = [
  {
    buyerCode: 'DEMO#',
    buyerName: 'Demo Retail',
    address: 'Keizersgracht 100, 1015 CV Amsterdam',
    country: 'Netherlands',
    contactPerson: 'Anna de Jong',
    email: 'anna@demoretail.nl',
    phone: '+31 20 555 0101',
    currency: 'USD',
    paymentTerms: 'Advance 30% + 70% on BL',
    consigneeName: 'Demo Retail B.V.',
    consigneeAddress: 'Keizersgracht 100, 1015 CV Amsterdam, Netherlands',
    notifyPartyName: 'Demo Retail Logistics',
    notifyPartyAddress: 'Waalhaven Z.z. 19, 3089 JH Rotterdam, Netherlands',
    destination: 'Netherlands',
    portOfDischarge: 'Rotterdam',
    finalDestination: 'NETHERLANDS',
    priceTerms: 'FOB Jaipur, India',
    shipMode: 'Ship',
    freightTerms: 'Collect',
    addresses: [
      {
        label: 'Amsterdam head office',
        name: 'Demo Retail B.V.',
        address: 'Keizersgracht 100, 1015 CV Amsterdam',
        country: 'Netherlands',
      },
      {
        label: 'Rotterdam warehouse',
        name: 'Demo Retail Logistics',
        address: 'Waalhaven Z.z. 19, 3089 JH Rotterdam',
        country: 'Netherlands',
      },
    ],
  },
  {
    buyerCode: 'TWA#',
    buyerName: 'Trade Word',
    address: '12 Harbour Road, New York',
    country: 'USA',
    contactPerson: 'Michael Reed',
    email: 'michael@tradeword.com',
    phone: '+1 212 555 0142',
    currency: 'USD',
    paymentTerms: 'TT 45 Days',
    consigneeName: 'Trade Word Inc',
    consigneeAddress: '12 Harbour Road, New York, NY 10004, USA',
    destination: 'USA',
    portOfDischarge: 'New York',
    finalDestination: 'USA',
    priceTerms: 'FOB Jaipur, India',
    shipMode: 'Ship',
    freightTerms: 'Collect',
  },
  {
    buyerCode: 'GBL#',
    buyerName: 'Global Bags Ltd',
    address: '45 Camden High St, London',
    country: 'UK',
    contactPerson: 'Sarah Whitmore',
    email: 'sarah@globalbags.co.uk',
    phone: '+44 20 7946 0321',
    currency: 'GBP',
    paymentTerms: 'LC 60 Days',
    consigneeName: 'Global Bags Ltd',
    consigneeAddress: '45 Camden High St, London NW1 7JE, United Kingdom',
    destination: 'UK',
    portOfDischarge: 'Tilbury',
    finalDestination: 'UNITED KINGDOM',
    priceTerms: 'FOB Jaipur, India',
    shipMode: 'Ship',
    freightTerms: 'Prepaid',
  },
  {
    buyerCode: 'ECO#',
    buyerName: 'EcoCarry GmbH',
    address: 'Speicherstadt 5, Hamburg',
    country: 'Germany',
    contactPerson: 'Jonas Becker',
    email: 'jonas@ecocarry.de',
    phone: '+49 40 3080 2211',
    currency: 'EUR',
    paymentTerms: 'TT 30 Days',
    consigneeName: 'EcoCarry GmbH',
    consigneeAddress: 'Speicherstadt 5, 20457 Hamburg, Germany',
    destination: 'Germany',
    portOfDischarge: 'Hamburg',
    finalDestination: 'GERMANY',
    priceTerms: 'CIF',
    shipMode: 'Ship',
    freightTerms: 'Prepaid',
  },
  {
    buyerCode: 'NSA#',
    buyerName: 'Nordic Sacks AB',
    address: 'Sveavagen 44, Stockholm',
    country: 'Sweden',
    contactPerson: 'Erik Lindqvist',
    email: 'erik@nordicsacks.se',
    phone: '+46 8 545 1220',
    currency: 'EUR',
    paymentTerms: 'LC 60 Days',
    consigneeName: 'Nordic Sacks AB',
    consigneeAddress: 'Sveavagen 44, 111 34 Stockholm, Sweden',
    destination: 'Sweden',
    portOfDischarge: 'Stockholm',
    finalDestination: 'SWEDEN',
    priceTerms: 'FOB Jaipur, India',
    shipMode: 'Air',
    freightTerms: 'Collect',
  },
];

// ---------------------------------------------------------------------------
//  2. VENDORS - one for each kind of work Demo Retail's orders go through
// ---------------------------------------------------------------------------
const VENDORS = [
  {
    vendorName: 'Rajasthan Fabrics',
    category: 'Fabric',
    poInitials: 'RF',
    address: 'Plot 12, RIICO Industrial Area, Sitapura',
    city: 'Jaipur',
    pinCode: '302022',
    gstNo: '08AABCR1234K1Z5',
    contactPerson: 'Suresh Agarwal',
    phone: '+91 98290 11223',
    email: 'sales@rajfabrics.in',
    bankDetails: 'HDFC 50200012345678',
    remarks: 'Cotton canvas, jute, recycled cotton and lining fabric',
  },
  {
    vendorName: 'Metro Accessories',
    category: 'Accessories',
    poInitials: 'MA',
    address: 'Shop 8, Johari Bazar',
    city: 'Jaipur',
    pinCode: '302003',
    gstNo: '08AACCM5678L1Z2',
    contactPerson: 'Vikram Jain',
    phone: '+91 98280 44556',
    email: 'info@metroacc.in',
    bankDetails: 'ICICI 001905001234',
    remarks: 'Zippers, snaps, buttons, webbing, handles, labels and thread',
  },
  {
    vendorName: 'Shilpa Tex Dyers',
    category: 'Dyeing',
    poInitials: 'SD',
    address: 'Dyeing Cluster, Bagru',
    city: 'Jaipur',
    pinCode: '303007',
    gstNo: '08AADCS9012M1Z8',
    contactPerson: 'Ramavtar Sharma',
    phone: '+91 94140 77889',
    email: 'shilpatex@gmail.com',
    bankDetails: 'SBI 30124567890',
    remarks: 'Piece dyeing of greige canvas; 2-3% shrinkage is normal',
  },
  {
    vendorName: 'Bagru Prints',
    category: 'Printing',
    poInitials: 'BP',
    address: 'Bagru Industrial Area',
    city: 'Jaipur',
    pinCode: '303007',
    gstNo: '08AAECB3456N1Z4',
    contactPerson: 'Mahesh Chhipa',
    phone: '+91 93140 22110',
    email: 'bagruprints@gmail.com',
    bankDetails: 'PNB 0456002000123',
    remarks: 'Screen and hand-block printing on panels',
  },
  {
    vendorName: 'Sanganer Stitching Works',
    category: 'Stitching Unit',
    poInitials: 'SS',
    address: 'Industrial Area, Sanganer',
    city: 'Jaipur',
    pinCode: '302029',
    gstNo: '08AAGCS2345Q1Z1',
    contactPerson: 'Hemant Saini',
    phone: '+91 96490 55667',
    email: 'sanganerstitch@gmail.com',
    bankDetails: 'BOB 04510100012345',
    remarks: 'Outside stitching when the four in-house units are full - paid per piece',
  },
  {
    vendorName: 'QualiCheck Services',
    category: 'External QC',
    poInitials: 'QS',
    address: 'Malviya Nagar',
    city: 'Jaipur',
    pinCode: '302017',
    gstNo: '08AAHCQ6789R1Z6',
    contactPerson: 'Priya Nair',
    phone: '+91 90010 88990',
    email: 'ops@qualicheck.in',
    bankDetails: 'Kotak 8712345601',
    remarks: "Buyer-nominated inspection agency - AQL 2.5 / 4.0",
  },
  {
    vendorName: 'Jaipur Golden Roadways',
    category: 'Transport',
    poInitials: 'JG',
    address: 'Transport Nagar',
    city: 'Jaipur',
    pinCode: '302004',
    gstNo: '08AAJCJ4567S1Z3',
    contactPerson: 'Rakesh Choudhary',
    phone: '+91 94133 66778',
    email: 'booking@jgroadways.in',
    bankDetails: 'Axis 918020034567',
    remarks: 'Container haulage to Mundra / Nhava Sheva; local job-work pickups',
  },
  {
    vendorName: 'Packwell Packaging',
    category: 'Other',
    poInitials: 'PP',
    address: 'VKI Area, Road No. 9',
    city: 'Jaipur',
    pinCode: '302013',
    gstNo: '08AAKCP8901T1Z7',
    contactPerson: 'Deepak Khandelwal',
    phone: '+91 98292 33441',
    email: 'orders@packwell.in',
    bankDetails: 'HDFC 50200098765432',
    remarks: 'Polybags, export cartons and packing tape',
  },
  {
    vendorName: 'Shree Stationers',
    category: 'Other',
    poInitials: 'SH',
    address: 'Chaura Rasta',
    city: 'Jaipur',
    pinCode: '302003',
    gstNo: '08AALCS1122U1Z9',
    contactPerson: 'Anuj Goyal',
    phone: '+91 97828 11002',
    email: 'shreestationers@gmail.com',
    bankDetails: 'SBI 30987654321',
    remarks: 'Office stationery - pens, registers, A4 paper, toner',
  },
];

// ---------------------------------------------------------------------------
//  3. EMPLOYEES - department by department, so the numbers read in groups
// ---------------------------------------------------------------------------
const UNIT_1 = 'Unit 1 - Anil Kumar';
const UNIT_2 = 'Unit 2 - Mahipal';
const UNIT_3 = 'Unit 3 - Ramesh';
const UNIT_4 = 'Unit 4 - Suresh';

const EMPLOYEES = [
  // Procurement
  { empName: 'Dinesh Sir', department: 'Procurement', designation: 'Director', unitLine: 'Head Office' },
  { empName: 'Ravi Prajapat', department: 'Procurement', designation: 'Manager', unitLine: 'Main Store' },
  // Planning
  { empName: 'Vinay Sharma', department: 'Planning', designation: 'GM', unitLine: 'Head Office' },
  // Cutting
  { empName: 'Maharaj Singh', department: 'Cutting', designation: 'Supervisor', unitLine: 'Cutting Floor' },
  { empName: 'Bhagwan Sahay', department: 'Cutting', designation: 'Operator', unitLine: 'Cutting Floor' },
  // Stitching - each unit's supervisor, then its tailors. unitLine is the unit
  // exactly as L_StitchingUnit spells it: that is how a unit finds its people.
  { empName: 'Anil Kumar', department: 'Stitching', designation: 'Supervisor', unitLine: UNIT_1 },
  { empName: 'Kamla Devi', department: 'Stitching', designation: 'Tailor', unitLine: UNIT_1 },
  { empName: 'Mohd. Salim', department: 'Stitching', designation: 'Tailor', unitLine: UNIT_1 },
  { empName: 'Mahipal Yadav', department: 'Stitching', designation: 'Supervisor', unitLine: UNIT_2 },
  { empName: 'Shabana Bano', department: 'Stitching', designation: 'Tailor', unitLine: UNIT_2 },
  { empName: 'Om Prakash', department: 'Stitching', designation: 'Tailor', unitLine: UNIT_2 },
  { empName: 'Ramesh Kumar', department: 'Stitching', designation: 'Supervisor', unitLine: UNIT_3 },
  { empName: 'Geeta Saini', department: 'Stitching', designation: 'Tailor', unitLine: UNIT_3 },
  { empName: 'Raju Bairwa', department: 'Stitching', designation: 'Tailor', unitLine: UNIT_3 },
  { empName: 'Suresh Meena', department: 'Stitching', designation: 'Supervisor', unitLine: UNIT_4 },
  { empName: 'Pinky Kumari', department: 'Stitching', designation: 'Tailor', unitLine: UNIT_4 },
  { empName: 'Sunil Jangid', department: 'Stitching', designation: 'Tailor', unitLine: UNIT_4 },
  // Printing
  { empName: 'Kailash Chhipa', department: 'Printing', designation: 'Supervisor', unitLine: 'Print Table' },
  // QC
  { empName: 'Manoj Verma', department: 'QC', designation: 'Supervisor', unitLine: 'QC Hall' },
  { empName: 'Sunita Devi', department: 'QC', designation: 'Checker', unitLine: 'QC Hall' },
  { empName: 'Rekha Sharma', department: 'QC', designation: 'Checker', unitLine: 'QC Hall' },
  // Packing
  { empName: 'Pooja Meena', department: 'Packing', designation: 'Supervisor', unitLine: 'Packing Hall' },
  { empName: 'Lalit Saini', department: 'Packing', designation: 'Operator', unitLine: 'Packing Hall' },
  // Dispatch
  { empName: 'Govind Singh', department: 'Dispatch', designation: 'Supervisor', unitLine: 'Dispatch Bay' },
  // Finishing - the Ironing screen offers everyone whose designation is Ironer.
  { empName: 'Prem Shankar', department: 'Finishing', designation: 'Supervisor', unitLine: 'Ironing' },
  { empName: 'Bhanwar Lal', department: 'Finishing', designation: 'Ironer', unitLine: 'Ironing' },
  { empName: 'Santosh Kanwar', department: 'Finishing', designation: 'Ironer', unitLine: 'Ironing' },
  { empName: 'Kishan Lal', department: 'Finishing', designation: 'Ironer', unitLine: 'Ironing' },
  { empName: 'Sita Devi', department: 'Finishing', designation: 'Ironer', unitLine: 'Ironing' },
  { empName: 'Hanuman Prasad', department: 'Finishing', designation: 'Ironer', unitLine: 'Ironing' },
  // Alteration - the Alteration screen offers everyone in this department.
  { empName: 'Farida Begum', department: 'Alteration', designation: 'Supervisor', unitLine: 'Alteration Unit' },
  { empName: 'Mukesh Saini', department: 'Alteration', designation: 'Tailor', unitLine: 'Alteration Unit' },
  { empName: 'Rubina Khatoon', department: 'Alteration', designation: 'Tailor', unitLine: 'Alteration Unit' },
  { empName: 'Naresh Bairwa', department: 'Alteration', designation: 'Tailor', unitLine: 'Alteration Unit' },
  { empName: 'Savitri Devi', department: 'Alteration', designation: 'Operator', unitLine: 'Alteration Unit' },
  { empName: 'Imran Khan', department: 'Alteration', designation: 'Operator', unitLine: 'Alteration Unit' },
];

// ---------------------------------------------------------------------------
//  4. STYLES - all five for Demo Retail
// ---------------------------------------------------------------------------
const EFFECTIVE_FROM = '2026-10-01';

/** Trims every style carries. */
const wovenLabel = { itemCategory: 'Accessories', accessoriesItem: 'Woven Label', uom: 'Pcs', avgUtilisationPerPiece: '1', wastagePct: '0.01', hsnCode: '58071010', description: 'Main label, centred on the inside back' };
const careLabel = { itemCategory: 'Accessories', accessoriesItem: 'Care Label', uom: 'Pcs', avgUtilisationPerPiece: '1', wastagePct: '0.01', hsnCode: '58071090', description: 'Care label in the left side seam' };
const hangTag = { itemCategory: 'Accessories', accessoriesItem: 'Hang Tag', uom: 'Pcs', avgUtilisationPerPiece: '1', wastagePct: '0.01', hsnCode: '48219090', description: 'Demo Retail price tag' };

const STYLES = [
  {
    // Exactly the tech pack in the assistant's library (techpack-TB-DEMO-001.pdf).
    styleNo: 'TB-DEMO-001',
    styleDescription: 'Canvas Tote - lined, inside zip pocket, magnetic snap',
    category: 'Tote Bag',
    fabricContent: '100% Cotton',
    colorCode: 'Night Black',
    avgFabricUtilizationPerPc: '0.85',
    sizeGroup: 'Medium',
    bagsPerPacket: 10,
    packetsPerCarton: 4,
    qtyPerCarton: 40,
    hourlyTarget: '12',
    bagLength: '38', bagHeight: '42', gussetWidth: '12', handleDrop: '60', dimensionUom: 'cm',
    closure: 'Magnetic Snap',
    lining: 'Polyester',
    artworkVersion: 'TP-v1',
    remarks: 'Tolerance +/- 0.5 cm on all dimensions. 10-12 stitches per inch. Needle detection before packing; carton max 15 kg.',
    bom: [
      { itemCategory: 'Fabric', subCategory: '12 oz', content: '100% Cotton', gsm: '340 GSM', count: '12x12', construction: '76x28', colorCode: 'Night Black', uom: 'Mtrs', avgUtilisationPerPiece: '0.85', wastagePct: '0.03', hsnCode: '52091200', description: '12 oz cotton canvas body' },
      { itemCategory: 'Fabric', colorCode: 'Night Black', uom: 'Mtrs', avgUtilisationPerPiece: '0.55', wastagePct: '0.03', hsnCode: '54075200', description: '100% polyester lining', variant: 'Black' },
      { itemCategory: 'Accessories', accessoriesItem: 'Newar / Webbing', uom: 'Mtrs', avgUtilisationPerPiece: '1.4', wastagePct: '0.02', hsnCode: '58063200', description: 'Cotton webbing handles', variant: '2.5 cm', remarks: '2 handles x 70 cm (60 cm drop + 5 cm each end), 4 bar tacks each end' },
      { itemCategory: 'Accessories', accessoriesItem: 'Zipper', accessoryType: '#5 metal 20cm', uom: 'Pcs', avgUtilisationPerPiece: '1', wastagePct: '0.01', hsnCode: '96071110', description: 'YKK #5 metal zip, color 580', remarks: 'Inside pocket only' },
      { itemCategory: 'Accessories', accessoriesItem: 'Snap Button', uom: 'Pcs', avgUtilisationPerPiece: '1', wastagePct: '0.02', hsnCode: '96062200', description: 'Magnetic snap, main compartment', variant: '18 mm' },
      wovenLabel, careLabel, hangTag,
    ],
    components: [
      { componentType: 'FRONT_PANEL', name: 'Front Panel', piecesPerBag: 1, cutLength: '44', cutWidth: '40', bomLineNo: 1 },
      { componentType: 'BACK_PANEL', name: 'Back Panel', piecesPerBag: 1, cutLength: '44', cutWidth: '40', bomLineNo: 1 },
      { componentType: 'GUSSET', name: 'Side + Base Gusset', piecesPerBag: 1, cutLength: '124', cutWidth: '14', bomLineNo: 1 },
      { componentType: 'LINING', name: 'Lining Body', piecesPerBag: 2, cutLength: '43', cutWidth: '39', bomLineNo: 2 },
      { componentType: 'POCKET', name: 'Inside Zip Pocket', piecesPerBag: 2, cutLength: '20', cutWidth: '22', bomLineNo: 2 },
      { componentType: 'HANDLE', name: 'Webbing Handle', piecesPerBag: 2, cutLength: '70', bomLineNo: 3 },
    ],
  },
  {
    // Greige canvas bought Natural and sent to the dyer for Navy Blue.
    styleNo: 'TB-DEMO-002',
    styleDescription: 'Shopper - piece-dyed navy, gusset and base board',
    category: 'Shopper',
    fabricContent: 'Canvas Cotton',
    colorCode: 'Navy Blue',
    avgFabricUtilizationPerPc: '1.1',
    sizeGroup: 'Large',
    bagsPerPacket: 10,
    packetsPerCarton: 3,
    qtyPerCarton: 30,
    hourlyTarget: '10',
    bagLength: '45', bagHeight: '38', gussetWidth: '16', handleDrop: '28', dimensionUom: 'cm',
    closure: 'Open Top',
    lining: 'Unlined',
    remarks: 'Fabric is bought greige (Natural) and piece-dyed Navy Blue before cutting.',
    bom: [
      { itemCategory: 'Fabric', subCategory: '10 oz', content: 'Canvas Cotton', gsm: '280 GSM', count: '10x6', construction: '48x28', colorCode: 'Natural', uom: 'Mtrs', avgUtilisationPerPiece: '1.1', wastagePct: '0.03', hsnCode: '52091100', description: 'Greige canvas, dyed Navy Blue at the dyer' },
      { itemCategory: 'Accessories', accessoriesItem: 'Cotton Handle', accessoryType: '1.5" webbing', uom: 'Pcs', avgUtilisationPerPiece: '2', wastagePct: '0.01', hsnCode: '63079090', description: 'Short cotton handle, navy', variant: '28 cm drop' },
      { itemCategory: 'Accessories', accessoriesItem: 'Insulation Sheet', uom: 'Pcs', avgUtilisationPerPiece: '1', wastagePct: '0.01', description: 'Base board insert', variant: '44 x 15 cm' },
      wovenLabel, careLabel, hangTag,
    ],
    components: [
      { componentType: 'FRONT_PANEL', name: 'Front Panel', piecesPerBag: 1, cutLength: '41', cutWidth: '48', bomLineNo: 1 },
      { componentType: 'BACK_PANEL', name: 'Back Panel', piecesPerBag: 1, cutLength: '41', cutWidth: '48', bomLineNo: 1 },
      { componentType: 'GUSSET', name: 'Side Gusset', piecesPerBag: 2, cutLength: '41', cutWidth: '19', bomLineNo: 1 },
      { componentType: 'BASE', name: 'Base', piecesPerBag: 1, cutLength: '48', cutWidth: '19', bomLineNo: 1 },
      { componentType: 'HANDLE', name: 'Cotton Handle', piecesPerBag: 2, bomLineNo: 2 },
    ],
  },
  {
    // Printed at the printer before stitching.
    styleNo: 'TB-DEMO-003',
    styleDescription: 'Printed Tote - front panel screen print, long handle',
    category: 'Tote Bag',
    fabricContent: '100% Cotton',
    colorCode: 'Off White',
    avgFabricUtilizationPerPc: '0.75',
    sizeGroup: 'Free Size',
    bagsPerPacket: 10,
    packetsPerCarton: 5,
    qtyPerCarton: 50,
    hourlyTarget: '15',
    bagLength: '38', bagHeight: '42', handleDrop: '65', dimensionUom: 'cm',
    closure: 'Open Top',
    lining: 'Unlined',
    printPlacement: 'Front panel, centred, 25 x 25 cm, 2-color screen print (Night Black + Rust). Printed on the cut panel before stitching.',
    artworkVersion: 'ART-003 v2',
    bom: [
      { itemCategory: 'Fabric', subCategory: '10 oz', content: '100% Cotton', gsm: '280 GSM', count: '10x6', construction: '48x28', colorCode: 'Off White', uom: 'Mtrs', avgUtilisationPerPiece: '0.75', wastagePct: '0.03', hsnCode: '52091100', description: '10 oz cotton canvas, Off White' },
      { itemCategory: 'Accessories', accessoriesItem: 'Cotton Handle', accessoryType: '1.25" webbing', uom: 'Pcs', avgUtilisationPerPiece: '2', wastagePct: '0.01', hsnCode: '63079090', description: 'Long cotton webbing handle', variant: '65 cm drop' },
      wovenLabel, careLabel, hangTag,
    ],
    components: [
      { componentType: 'FRONT_PANEL', name: 'Printed Front Panel', piecesPerBag: 1, cutLength: '44', cutWidth: '40', bomLineNo: 1, remarks: 'Goes to the printer before stitching' },
      { componentType: 'BACK_PANEL', name: 'Back Panel', piecesPerBag: 1, cutLength: '44', cutWidth: '40', bomLineNo: 1 },
      { componentType: 'HANDLE', name: 'Cotton Handle', piecesPerBag: 2, bomLineNo: 2 },
    ],
  },
  {
    styleNo: 'TB-DEMO-004',
    styleDescription: 'Jute Basic Bag - cotton lined, jute handle',
    category: 'Basic Bag',
    fabricContent: '100% Jute',
    colorCode: 'Natural',
    avgFabricUtilizationPerPc: '0.95',
    sizeGroup: 'Large',
    bagsPerPacket: 10,
    packetsPerCarton: 3,
    qtyPerCarton: 30,
    hourlyTarget: '10',
    bagLength: '42', bagHeight: '36', gussetWidth: '14', handleDrop: '25', dimensionUom: 'cm',
    closure: 'Open Top',
    lining: 'Cotton',
    bom: [
      { itemCategory: 'Fabric', subCategory: '16 oz', content: '100% Jute', gsm: '400 GSM', count: '8x4', colorCode: 'Natural', uom: 'Mtrs', avgUtilisationPerPiece: '0.95', wastagePct: '0.04', hsnCode: '53101019', description: 'Laminated jute body' },
      { itemCategory: 'Fabric', subCategory: '8 oz', content: '100% Cotton', gsm: '220 GSM', count: '20x20', construction: '60x60', colorCode: 'Natural', uom: 'Mtrs', avgUtilisationPerPiece: '0.6', wastagePct: '0.03', hsnCode: '52081190', description: 'Cotton lining' },
      { itemCategory: 'Accessories', accessoriesItem: 'Jute Handle', uom: 'Pcs', avgUtilisationPerPiece: '2', wastagePct: '0.01', hsnCode: '63079090', description: 'Padded jute handle', variant: '25 cm drop' },
      wovenLabel, careLabel, hangTag,
    ],
    components: [
      { componentType: 'FRONT_PANEL', name: 'Front Panel', piecesPerBag: 1, cutLength: '39', cutWidth: '45', bomLineNo: 1 },
      { componentType: 'BACK_PANEL', name: 'Back Panel', piecesPerBag: 1, cutLength: '39', cutWidth: '45', bomLineNo: 1 },
      { componentType: 'GUSSET', name: 'Side + Base Gusset', piecesPerBag: 1, cutLength: '112', cutWidth: '17', bomLineNo: 1 },
      { componentType: 'LINING', name: 'Lining Body', piecesPerBag: 2, cutLength: '38', cutWidth: '44', bomLineNo: 2 },
      { componentType: 'HANDLE', name: 'Jute Handle', piecesPerBag: 2, bomLineNo: 3 },
    ],
  },
  {
    // Recycled cotton bought Natural, dyed Olive Green.
    styleNo: 'TB-DEMO-005',
    styleDescription: 'Zip Pouch - recycled cotton, dyed olive',
    category: 'Pouch',
    fabricContent: 'Recycled Cotton',
    colorCode: 'Olive Green',
    avgFabricUtilizationPerPc: '0.3',
    sizeGroup: 'Small',
    bagsPerPacket: 20,
    packetsPerCarton: 10,
    qtyPerCarton: 200,
    hourlyTarget: '30',
    bagLength: '24', bagHeight: '16', gussetWidth: '6', dimensionUom: 'cm',
    closure: 'Zip',
    lining: 'Cotton',
    remarks: 'Fabric is piece-dyed Olive Green before cutting.',
    bom: [
      { itemCategory: 'Fabric', subCategory: '10 oz', content: 'Recycled Cotton', gsm: '260 GSM', count: '10x6', colorCode: 'Natural', uom: 'Mtrs', avgUtilisationPerPiece: '0.3', wastagePct: '0.03', hsnCode: '52091100', description: 'Recycled cotton, dyed Olive Green at the dyer' },
      { itemCategory: 'Fabric', subCategory: '8 oz', content: '100% Cotton', gsm: '220 GSM', count: '20x20', construction: '60x60', colorCode: 'Olive Green', uom: 'Mtrs', avgUtilisationPerPiece: '0.2', wastagePct: '0.03', hsnCode: '52081190', description: 'Cotton lining' },
      { itemCategory: 'Accessories', accessoriesItem: 'Zipper', uom: 'Pcs', avgUtilisationPerPiece: '1', wastagePct: '0.01', hsnCode: '96071910', description: 'Nylon zip, olive', variant: '#3 nylon 25 cm' },
      { itemCategory: 'Accessories', accessoriesItem: 'Puller', uom: 'Pcs', avgUtilisationPerPiece: '1', wastagePct: '0.01', hsnCode: '96072000', description: 'Leatherette zip puller', variant: '5 cm' },
      wovenLabel, careLabel,
    ],
    components: [
      { componentType: 'FRONT_PANEL', name: 'Front Panel', piecesPerBag: 1, cutLength: '19', cutWidth: '27', bomLineNo: 1 },
      { componentType: 'BACK_PANEL', name: 'Back Panel', piecesPerBag: 1, cutLength: '19', cutWidth: '27', bomLineNo: 1 },
      { componentType: 'LINING', name: 'Lining Body', piecesPerBag: 2, cutLength: '18', cutWidth: '26', bomLineNo: 2 },
    ],
  },
];

// ---------------------------------------------------------------------------
//  RUN
// ---------------------------------------------------------------------------
async function main() {
  process.stdout.write('\nFresh start - clearing documents and masters\n');
  const admin = await prisma.user.findUnique({ where: { username: 'admin' }, select: { id: true } });
  const actorId = admin?.id ?? null;

  const linkedUsers = await wipe();

  const buyers = [];
  for (const b of BUYERS) buyers.push(await buyerService.create(createBuyerSchema.parse(b), actorId));
  log(`buyers: ${buyers.map((b) => b.buyerName).join(', ')}`);

  for (const v of VENDORS) await vendorService.create(createVendorSchema.parse(v), actorId);
  log(`vendors: ${VENDORS.length} (${[...new Set(VENDORS.map((v) => v.category))].join(', ')})`);

  for (const e of EMPLOYEES) await employeeService.create(createEmployeeSchema.parse(e), actorId);
  log(`employees: ${EMPLOYEES.length} in ${new Set(EMPLOYEES.map((e) => e.department)).size} departments`);

  const demo = buyers[0];
  for (const s of STYLES) {
    const input = {
      ...s,
      buyerId: demo.id,
      bom: s.bom.map((l) => ({ ...l, effectiveFrom: EFFECTIVE_FROM })),
    };
    await styleService.create(createStyleSchema.parse(input), actorId);
  }
  log(`styles: ${STYLES.length} for ${demo.buyerName}`);

  // A login goes back to the person it was. One whose link was already lost -
  // a run that stopped half way - is matched on its full name instead.
  const was = new Map(linkedUsers.map((u) => [u.id, u.empName]));
  const relinked = [];
  for (const u of await prisma.user.findMany({ select: { id: true, username: true, fullName: true } })) {
    const name = was.get(u.id) ?? u.fullName;
    const emp = await prisma.employee.findFirst({ where: { empName: name }, select: { id: true } });
    if (!emp) {
      if (was.has(u.id)) log(`WARNING: login "${u.username}" was ${name}, who is not in the new employee list - left unlinked`);
      continue;
    }
    await prisma.user.update({ where: { id: u.id }, data: { employeeId: emp.id } });
    relinked.push(u.username);
  }
  log(`logins linked to their employee: ${relinked.join(', ')}`);
  process.stdout.write('Done.\n\n');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
