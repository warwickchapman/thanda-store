import test from 'node:test';
import assert from 'node:assert/strict';
import { prices, exclusion, reviewCatalogue, reviewVictronProductText, advanceHistory, changeSignature, zaWarehouseStock, needsAttention, catalogueCounts, archiveCompletionRecorded, readReviewDecisions } from '../src/lib/victron-catalogue-review.mjs';
import { readItems } from '../src/lib/victron-catalogue-service.mjs';
import { isVictron120VOnly, victron120VDescription } from '../src/lib/victron-voltage.mjs';
const now = Date.now(), observedAt = new Date(now).toISOString();
const p = { sku:'PMP482305012', description:'MultiPlus II', currency:'ZAR', price:525, enduser_price_zar:{price:1000}, price_break_price:400 };
const items = {'thanda-solar':[], 'sensible-solar':[]};
const run = options => reviewCatalogue({catalogue:[p], items, observedAt, now, ...options});
test('new item previews show the formatted Xero descriptions', () => {
  const product = { ...p, sku: 'SPR10098', description: 'Victron victron Controller <HQ2440 and >HQ2400' };
  const rows = run({ catalogue: [product] });
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.name === 'Victron Controller before HQ2440 and after HQ2400'));
});

test('Store text checks distinguish current differences from changes already synced', () => {
  const catalogue = [{ ...p, description: 'Victron MultiPlus II <HQ2440', product_data: { description: 'Supplier specification' } }];
  const successions = [{ predecessor_sku: 'PMP482305010', successor_sku: p.sku }];
  const listing = { sku: p.sku, name: 'Victron *120V* MultiPlus II before HQ2440',
    details: { description: 'Store specification', victronNameChange: {
      previous: 'MultiPlus I', current: 'MultiPlus II <HQ2440', observedAt,
    } } };
  const otherListings = [{ sku: 'PMP482305010', name: 'Predecessor' }, { sku: p.sku + 'R', name: 'Retail packaging' }];
  const review = storeProducts => reviewVictronProductText({ catalogue, storeProducts, items, successions, observedAt });
  const rows = review([listing, ...otherListings]);
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.kind, 'store-text');
  assert.deepEqual(row.replaces, ['PMP482305010']);
  assert.deepEqual(row.storeNameChange, { supplier: 'MultiPlus II <HQ2440', store: 'MultiPlus I', syncedAt: observedAt });
  assert.deepEqual(row.storeDescriptionChange, { supplier: 'Supplier specification', store: 'Store specification', syncedAt: null });
  assert.deepEqual(review([{ ...listing, details: { description: 'Victron Supplier specification' } }]), []);
  assert.equal(review([{ ...listing, name: 'Edited name' }])[0].storeNameChange.syncedAt, null);
});

test('Xero prefix review preserves separate descriptions and matches exact Victron SKUs by company', () => {
  const entry = { Code: p.sku, IsSold: true, IsPurchased: true, Description: 'MultiPlus sales wording',
    PurchaseDescription: 'Victron Existing purchase wording' };
  const rows = reviewVictronProductText({ catalogue: [p], storeProducts: [], successions: [], observedAt,
    items: { 'thanda-solar': [entry, { ...entry, Code: p.sku + 'R' }, { ...entry, Code: 'ADAPTER01', Name: 'Compatible with Victron' }],
      'sensible-solar': [{ ...entry, IsSold: false, PurchaseDescription: 'Custom purchase wording' }] } });
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.kind === 'xero-description' && row.sku === p.sku && !needsAttention(row)));
  assert.deepEqual(rows[0].xeroSalesDescription, { current: 'MultiPlus sales wording', proposed: 'Victron MultiPlus sales wording' });
  assert.equal(rows[0].xeroPurchaseDescription, null);
  assert.equal(rows[1].xeroSalesDescription, null);
  assert.equal(rows[1].xeroPurchaseDescription.proposed, 'Victron Custom purchase wording');

  const predecessor = 'PMP482305010';
  const historical = reviewVictronProductText({ catalogue: [p], storeProducts: [],
    successions: [{ predecessor_sku: predecessor, successor_sku: p.sku }], observedAt,
    items: { ...items, 'thanda-solar': [{ ...entry, Code: predecessor }, { ...entry, Code: predecessor + 'R' }] } });
  assert.deepEqual(historical.map(row => row.sku), [predecessor]);
  assert.deepEqual(historical[0].replacedBy, [p.sku]);
});
test('company cost policies use supplier prices, not quantity breaks; explicit list takes precedence', () => {
  assert.deepEqual(prices(p), {cost:525,list:1000,sensible:600,listSource:'eorder'});
  assert.equal(prices({...p,price:450}).sensible,600);
  assert.equal(prices({...p,enduser_price_zar:null}).sensible,600);
  assert.ok(prices({...p,currency:null}).error);
  assert.deepEqual(run().map(r=>r.proposed).sort((a,b)=>a-b),[525,600]);
});
test('panel prefixes exclude panels without excluding category accessories or SolarSense', () => {
  for (const sku of ['SPM123','SPP123','spm123']) assert.ok(exclusion({...p,sku}));
  for (const [sku,description] of [['SCA520500000','Solar panel MC4-Y connector'],['SLS300175100','SolarSense 750']]) {
    const product = {...p,sku,description,category:'Solar panels and cables',subcategory:'Cables, connectors and accessories for solar panels'};
    assert.equal(exclusion(product),null);
    assert.ok(run({catalogue:[product]}).every(row => row.kind === 'new'));
  }
  assert.equal(exclusion({...p,description:'SmartSolar MPPT charge controller'}),null);
});

test('120V-only models follow normal creation with a labelled description', () => {
  const product = { ...p, description: 'Victron Blue Smart Charger 120V NEMA', all_stock_by_warehouse: { af_sa_inzuzo: 0 } };
  const rows = run({ catalogue: [product] });
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.kind === 'new' && row.reason === null));
  assert.ok(rows.every(row => row.name === 'Victron *120V* Blue Smart Charger 120V NEMA'));
  assert.equal(victron120VDescription(rows[0].name), rows[0].name);
  assert.equal(victron120VDescription('Victron Energy 120 VAC Charger'), 'Victron *120V* Charger');
  assert.equal(isVictron120VOnly('Charger 100–120 V AC'), true);
  assert.equal(isVictron120VOnly({ description: 'Charger 120V', category: 'DC-DC converters' }), true);
  assert.equal(isVictron120VOnly('Charger 120V/230VAC'), false);
  assert.equal(isVictron120VOnly('Charger 120–240 V AC'), false);
  assert.equal(isVictron120VOnly('Controller 120 V DC'), false);
  assert.equal(run({ catalogue: [{ ...product, description: 'Dual-voltage charger 120V/230V' }] })[0].name, 'Victron Dual-voltage charger 120V/230V');
});

test('ZA warehouse evidence preserves unknown and never borrows generic or overseas stock', () => {
  for (const value of [undefined,null,'','   ',true,[],{},-1,Infinity,'-1','1e3','0x10','invalid']) {
    assert.equal(zaWarehouseStock({stock_quantity:99,all_stock_by_warehouse:{af_sa_inzuzo:value,eu_nl_arvato:123}}),null);
  }
  for (const value of [0,3,'0','35',' 4 ']) {
    assert.equal(zaWarehouseStock({all_stock_by_warehouse:{af_sa_inzuzo:value}}),Number(value));
  }
});

test('ZA-stocked review candidates sort first; zero and unknown remain visible, uncounted', () => {
  const catalogue = [
    {...p,sku:'PIN1',description:'Solar home system',all_stock_by_warehouse:{af_sa_inzuzo:0}},
    {...p,sku:'PIN2',description:'Solar home system',stock_quantity:99},
    {...p,sku:'PIN3',description:'Solar home system',all_stock_by_warehouse:{af_sa_inzuzo:3}},
    {...p,sku:'PIN4',description:'Solar home system',all_stock_by_warehouse:{af_sa_inzuzo:20}},
  ];
  const rows = run({catalogue});
  for (const company of Object.keys(items)) {
    const selected = rows.filter(row => row.company === company);
    assert.deepEqual(selected.map(row => row.sku),['PIN3','PIN4','PIN1','PIN2']);
    assert.ok(selected.every(row => row.kind === 'review'));
    assert.deepEqual(selected.map(row => row.zaStock),[3,20,0,null]);
    assert.equal(selected.filter(needsAttention).length,2);
  }
  const promoted = run({catalogue:catalogue.map(row => row.sku === 'PIN1' ? {...row,all_stock_by_warehouse:{af_sa_inzuzo:1}} : row)});
  assert.equal(promoted.filter(row => row.company === 'thanda-solar')[0].sku,'PIN1');
  assert.equal(promoted.filter(row => row.company === 'thanda-solar').filter(needsAttention).length,3);
});

test('review priority does not borrow successor, retail sibling or Xero stock', () => {
  const catalogue = [
    {...p,sku:'PMP482305010',description:'Solar home system'},
    {...p,description:'Solar home system',all_stock_by_warehouse:{af_sa_inzuzo:2}},
    {...p,sku:p.sku+'R',description:'Solar home system retail'},
  ];
  const existing = {...items,'thanda-solar':[{Code:'PMP482305010',ItemID:'old',QuantityOnHand:20,PurchaseDetails:{UnitPrice:525}}]};
  const rows=run({catalogue,items:existing,successions:[{predecessor_sku:'PMP482305010',successor_sku:p.sku}]});
  const old = rows.find(row => row.company === 'thanda-solar' && row.sku === 'PMP482305010');
  assert.equal(old.stock,20); assert.equal(old.zaStock,null); assert.equal(needsAttention(old),false);
  assert.deepEqual(old.replacedBy,[p.sku]);
  assert.equal(rows.find(row => row.sku === p.sku+'R').zaStock,null);
  assert.ok(rows.filter(row => row.kind === 'review' && needsAttention(row)).every(row => row.sku === p.sku));
});

test('silenced review rows do not alert; return to ZA stock alerts without quantity churn', () => {
  const candidate={...p,description:'Solar home system',all_stock_by_warehouse:{af_sa_inzuzo:0}};
  const quiet=run({catalogue:[candidate]});
  assert.equal(changeSignature(quiet),changeSignature([]));
  assert.equal(changeSignature(run({catalogue:[{...candidate,price:526}]})),changeSignature(quiet));
  const stocked=run({catalogue:[{...candidate,all_stock_by_warehouse:{af_sa_inzuzo:1}}]});
  const more=run({catalogue:[{...candidate,all_stock_by_warehouse:{af_sa_inzuzo:5}}]});
  assert.notEqual(changeSignature(quiet),changeSignature(stocked));
  assert.equal(changeSignature(stocked),changeSignature(more));
  assert.equal(changeSignature(quiet),changeSignature(run({catalogue:[candidate]})));
});

test('ZA quantity changes do not invalidate existing price or creation approvals', () => {
  for (const existing of [items,{...items,'thanda-solar':[{Code:p.sku,ItemID:'x',PurchaseDetails:{UnitPrice:400}}]}]) {
    const before=run({items:existing,catalogue:[{...p,all_stock_by_warehouse:{af_sa_inzuzo:0}}]});
    const after=run({items:existing,catalogue:[{...p,all_stock_by_warehouse:{af_sa_inzuzo:10}}]});
    assert.deepEqual(before.map(row => row.fingerprint),after.map(row => row.fingerprint));
    assert.equal(changeSignature(before),changeSignature(after));
  }
});

const advisoryProduct = {...p,description:'Solar home system',all_stock_by_warehouse:{af_sa_inzuzo:3}};
const xeroAdvisory = cost => ({...items,'thanda-solar':[{Code:p.sku,ItemID:'item',IsPurchased:true,PurchaseDetails:{UnitPrice:cost}}]});
test('review actions distinguish missing items, cost changes and existing current costs', () => {
  assert.equal(run({catalogue:[advisoryProduct]})[0].reviewAction,'new');
  const changed=run({catalogue:[advisoryProduct],items:xeroAdvisory(400)}).find(row=>row.company==='thanda-solar');
  const current=run({catalogue:[advisoryProduct],items:xeroAdvisory(525)}).find(row=>row.company==='thanda-solar');
  assert.equal(changed.reviewAction,'price'); assert.equal(current.reviewAction,'keep');
  assert.match(changed.approvalReason,/Solar home system/); assert.equal(changed.reviewBlocker,null);
});

test('accepting regional advice cannot waive pricing, panel, alias, phase-out or purchasing gates', () => {
  const approval={company:'thanda-solar',sku:p.sku,approvedReason:exclusion(advisoryProduct)};
  for (const price of [0,-1,null,'invalid']) {
    const row=run({catalogue:[{...advisoryProduct,price}],decisions:[approval]}).find(row=>row.company==='thanda-solar');
    assert.equal(row.kind,'review'); assert.equal(row.reviewAction,null); assert.ok(row.reviewBlocker);
  }
  const disabled={...xeroAdvisory(400),'thanda-solar':[{...xeroAdvisory(400)['thanda-solar'][0],IsPurchased:false}]};
  assert.equal(run({catalogue:[advisoryProduct],items:disabled,decisions:[approval]}).find(row=>row.company==='thanda-solar').reviewAction,null);
  for (const changes of [{IsPurchased:null},{IsPurchased:undefined},{ItemID:null}]) {
    const uncertain={...xeroAdvisory(525),'thanda-solar':[{...xeroAdvisory(525)['thanda-solar'][0],...changes}]};
    const row=run({catalogue:[advisoryProduct],items:uncertain}).find(row=>row.company==='thanda-solar');
    assert.equal(row.reviewAction,null); assert.ok(row.reviewBlocker);
  }
  const aliases={...items,'thanda-solar':[{Code:p.sku+'R'}]};
  assert.equal(run({catalogue:[advisoryProduct],items:aliases,decisions:[approval]}).find(row=>row.company==='thanda-solar').reviewAction,null);
  const old={...advisoryProduct,description:'Solar home system Available until stock 0'};
  assert.equal(run({catalogue:[old],decisions:[approval]}).find(row=>row.company==='thanda-solar').reviewAction,null);
  const panel={...advisoryProduct,sku:'SPM123'};
  assert.equal(run({catalogue:[panel],decisions:[{...approval,sku:panel.sku,approvedReason:exclusion(panel)}]}).find(row=>row.company==='thanda-solar').reviewAction,null);
});

test('approval accepts only the same advisory, company and literal SKU, never successors or retail siblings', () => {
  const approval={company:'thanda-solar',sku:p.sku,approvedReason:exclusion(advisoryProduct)};
  const rows=run({catalogue:[advisoryProduct],decisions:[approval]});
  assert.equal(rows.find(row=>row.company==='thanda-solar').kind,'new');
  assert.equal(rows.find(row=>row.company==='sensible-solar').kind,'review');
  assert.equal(run({catalogue:[advisoryProduct],items:xeroAdvisory(525),decisions:[approval]}).filter(row=>row.company==='thanda-solar' && row.kind!=='selling').length,0);
  for (const sku of ['PMP482305010',p.sku+'R']) {
    const row=run({catalogue:[{...advisoryProduct,sku}],decisions:[approval],successions:[{predecessor_sku:'PMP482305010',successor_sku:p.sku}]}).find(row=>row.company==='thanda-solar');
    assert.equal(row.kind,'review');
  }
});

test('previous combined voltage and solar-home-system approvals preserve the remaining advice', async () => {
  const shippingAdvice = exclusion(advisoryProduct);
  const oldVoltageAdvice = '120V-only model: South African eligibility requires review.';
  const db = { query: async () => ({ rows: [
    { action: 'review-approved', company: 'thanda-solar', sku: p.sku, approved_reason: `${oldVoltageAdvice} ${shippingAdvice}` },
    { action: 'review-approved', company: 'sensible-solar', sku: p.sku, approved_reason: oldVoltageAdvice },
  ] }) };
  const rows = run({ catalogue: [advisoryProduct], decisions: await readReviewDecisions(db) });
  assert.equal(rows.find(row => row.company === 'thanda-solar').kind, 'new');
  assert.equal(rows.find(row => row.company === 'sensible-solar').kind, 'review');
});

test('ignore is company/SKU scoped, expires at its deadline and suppresses stock arrivals while active', () => {
  const ignoredUntil=new Date(now+90*86400000).toISOString();
  const decision={company:'thanda-solar',sku:p.sku,ignoredUntil};
  const before=run({catalogue:[advisoryProduct]});
  const rows=run({catalogue:[advisoryProduct],decisions:[decision]});
  const ignored=rows.find(row=>row.company==='thanda-solar');
  assert.equal(ignored.ignoredUntil,ignoredUntil); assert.equal(needsAttention(ignored),false);
  assert.equal(rows.find(row=>row.company==='sensible-solar').ignoredUntil,null);
  assert.equal(before.find(row=>row.company==='thanda-solar').fingerprint,ignored.fingerprint);
  const zero=run({catalogue:[{...advisoryProduct,all_stock_by_warehouse:{af_sa_inzuzo:0}}],decisions:[decision]});
  assert.equal(needsAttention(zero.find(row=>row.company==='thanda-solar')),false);
  for (const expiry of [new Date(now).toISOString(),new Date(now-1).toISOString()]) {
    const expired=run({catalogue:[advisoryProduct],decisions:[{...decision,ignoredUntil:expiry}]}).find(row=>row.company==='thanda-solar');
    assert.equal(expired.ignoredUntil,null); assert.equal(needsAttention(expired),true);
    assert.notEqual(changeSignature([ignored]),changeSignature([expired]));
  }
  const alias=run({catalogue:[{...advisoryProduct,sku:p.sku+'R'}],decisions:[decision]}).find(row=>row.company==='thanda-solar');
  assert.equal(needsAttention(alias),true);
});

test('ignore leaves ordinary price changes and archive candidates in their queues', () => {
  const decision={company:'thanda-solar',sku:p.sku,ignoredUntil:new Date(now+90*86400000).toISOString()};
  const price=run({items:xeroAdvisory(400),decisions:[decision]}).find(row=>row.company==='thanda-solar');
  assert.equal(price.kind,'price'); assert.equal(needsAttention(price),true);
  const archive=run({items:xeroAdvisory(400),catalogue:[{...p,description:'Available until stock 0',stock_quantity:0}],decisions:[decision]}).find(row=>row.company==='thanda-solar');
  assert.equal(archive.kind,'archive'); assert.equal(archive.eligibleForArchiveReview,true);
  assert.equal(needsAttention(archive),false);
});
test('company totals count update work, not archives, silenced reviews or replacement-family stock', () => {
  const row = (company, sku, kind, fields = {}) => ({ company, sku, kind, ...fields });
  const rows = [
    row('thanda-solar','PMP482305010','price'),
    row('thanda-solar','ORI121236120','selling'),
    row('thanda-solar','PMP482305012','new'),
    row('thanda-solar','PMP482305012R','review',{zaStock:1}),
    row('thanda-solar','IGNORED','review',{zaStock:5,ignoredUntil:'2027-01-01'}),
    ...[0,null,undefined,-1,'3'].map((zaStock,i)=>row('thanda-solar',`SILENCED${i}`,'review',{zaStock})),
    row('thanda-solar','RETIRED','archive',{stock:0,eligibleForArchiveReview:true}),
    row('thanda-solar','UNKNOWN_KIND','other'),
    row('sensible-solar','NEW','new'),
    row('sensible-solar','RETIRED','archive'),
    row('other-company','OTHER','price'),
  ];
  assert.deepEqual(catalogueCounts(rows), {
    'thanda-solar':{price:1,selling:1,new:1,review:1,archive:1,total:4},
    'sensible-solar':{price:0,selling:0,new:1,review:0,archive:1,total:1},
  });
  assert.deepEqual(catalogueCounts([]), {
    'thanda-solar':{price:0,selling:0,new:0,review:0,archive:0,total:0},
    'sensible-solar':{price:0,selling:0,new:0,review:0,archive:0,total:0},
  });
  assert.equal(changeSignature(rows.filter(r=>r.kind==='archive')),changeSignature([]));
});
test('successors are separate definitions; retail alias is manual review', () => {
  const successions=[{predecessor_sku:'PMP482305010',successor_sku:p.sku}];
  const existing={...items,'thanda-solar':[{Code:'PMP482305010',ItemID:'old',Name:'Victron predecessor',PurchaseDetails:{UnitPrice:123},QuantityOnHand:2}]};
  const rows=run({items:existing,successions});
  assert.equal(rows.find(r=>r.company==='thanda-solar' && r.sku===p.sku).kind,'new');
  assert.deepEqual(rows.find(r=>r.sku===p.sku).replaces,['PMP482305010']);
  assert.ok(rows.find(r=>r.sku==='PMP482305010').replacedBy.includes(p.sku));
  const aliases=run({items:{...items,'thanda-solar':[{Code:p.sku+'R'}]}});
  assert.match(aliases.find(r=>r.company==='thanda-solar').reason,/alias/);
});
test('failed/stale evidence does not establish changes or absences', () => {
  assert.throws(()=>run({catalogue:[]}),/complete/);
  assert.throws(()=>run({observedAt:'2020-01-01'}),/24 hours/);
  assert.throws(()=>run({items:{}}),/Complete Xero/);
});
test('absence counts distinct observation days and clears on return', () => {
  const first=advanceHistory({OLD:{day:null,absentDays:0}},[p],'2026-10-05');
  const same=advanceHistory(first,[p],'2026-10-05'); assert.equal(same.OLD.absentDays,1);
  const next=advanceHistory(same,[p],'2026-10-06'); assert.equal(next.OLD.absentDays,2);
  assert.equal(advanceHistory(next,[p,{sku:'OLD'}],'2026-10-06').OLD.absentDays,0);
});
test('unchanged proposals do not repeat alerts when observations refresh', () => {
  assert.equal(changeSignature(run()),changeSignature(run({observedAt:new Date(now+1000).toISOString()})));
  assert.notEqual(changeSignature(run()),changeSignature(run({catalogue:[{...p,price:526}]})));
});
test('cost parity skips proposals but missing Xero cost is not zero', () => {
  const existing={...items,'thanda-solar':[{Code:p.sku,ItemID:'x',IsPurchased:true,PurchaseDetails:{UnitPrice:525}}]};
  assert.equal(run({items:existing}).filter(r=>r.company==='thanda-solar' && r.kind!=='selling').length,0);
});
test('Hub reads reject cross-tenant and incomplete evidence', async () => {
  const request=async()=>Response.json({Items:[],_hub:{complete:true,snapshot:'1',observed_at:observedAt,company:'sensible-solar'}});
  await assert.rejects(()=>readItems('thanda-solar',request),/stale or incomplete/);
  await assert.rejects(()=>readItems('thanda-solar',async()=>Response.json({Items:[]})),/incomplete/);
});
test('explicit successor with confirmed supplier zero stock qualifies for retirement, unknown stock does not', () => {
  const successions=[{predecessor_sku:p.sku,successor_sku:'PMP482305014'}];
  const existing={...items,'thanda-solar':[{Code:p.sku,ItemID:'x',IsPurchased:true,PurchaseDetails:{UnitPrice:525},QuantityOnHand:0}]};
  const row=run({items:existing,successions,catalogue:[{...p,stock_quantity:0}]}).find(r=>r.company==='thanda-solar');
  assert.equal(row.kind,'archive'); assert.equal(row.eligibleForArchiveReview,true);
  assert.equal(run({items:existing,successions}).filter(r=>r.company==='thanda-solar' && r.kind!=='selling').length,0);
});

test('missing list uses normal cost / 0.525 for both companies and new products', () => {
  for (const value of [undefined,null,'','   ']) {
    const product={...p,price:5245.28,enduser_price_zar:{price:value}};
    assert.deepEqual(prices(product),{cost:5245.28,list:9991.01,sensible:5994.61,listSource:'calculated'});
    assert.ok(run({catalogue:[product]}).every(r=>r.kind==='new' && r.listSource==='calculated'));
  }
  for (const value of [0,-1,'invalid',Infinity]) assert.ok(prices({...p,enduser_price_zar:{price:value}}).error);
});

test('cost approvals and alerts survive unchanged observations, stock and description changes', () => {
  const existing = Object.fromEntries(Object.keys(items).map(company => [company, [{
    Code: p.sku, ItemID: `${company}-item`, IsPurchased: true,
    PurchaseDetails: { UnitPrice: 400 }, QuantityOnHand: 1,
  }]]));
  const before = run({ items: existing });
  const refreshed = run({
    items: Object.fromEntries(Object.entries(existing).map(([company, entries]) => [company,
      entries.map(item => ({ ...item, QuantityOnHand: 2 }))])),
    observedAt: new Date(now + 1000).toISOString(),
    catalogue: [{ ...p, description: 'Updated supplier description' }],
    successions: [{ predecessor_sku: 'PMP482305010', successor_sku: p.sku }],
  });
  assert.deepEqual(before.map(r => r.fingerprint), refreshed.map(r => r.fingerprint));
  assert.equal(changeSignature(before), changeSignature(refreshed));
  assert.ok(refreshed.every(r => r.replaces.includes('PMP482305010')));
  assert.ok(refreshed.every(r => r.stock === 2));
  for (const changes of [
    { PurchaseDetails: { UnitPrice: 401 } }, { ItemID: 'different-item' }, { IsPurchased: false },
  ]) {
    const changed = run({ items: { ...existing, 'thanda-solar': [{ ...existing['thanda-solar'][0], ...changes }] } });
    assert.notEqual(before.find(r => r.company === 'thanda-solar').fingerprint,
      changed.find(r => r.company === 'thanda-solar').fingerprint);
  }
  const changedCost = run({ items: existing, catalogue: [{ ...p, price: 526 }] });
  assert.notEqual(before.find(r => r.company === 'thanda-solar').fingerprint,
    changedCost.find(r => r.company === 'thanda-solar').fingerprint);
  const changedList = run({ items: existing, catalogue: [{ ...p, enduser_price_zar: { price: 1010 } }] });
  assert.notEqual(before.find(r => r.company === 'sensible-solar').fingerprint,
    changedList.find(r => r.company === 'sensible-solar').fingerprint);
});

test('archive approvals still depend on stock and new-item approvals on selling price', () => {
  const existing = { ...items, 'thanda-solar': [{ Code: p.sku, ItemID: 'item', IsPurchased: true,
    PurchaseDetails: { UnitPrice: 400 }, QuantityOnHand: 0 }] };
  const options = { items: existing, catalogue: [{ ...p, description: 'Available until stock 0', stock_quantity: 0 }] };
  const before = run(options).find(r => r.company === 'thanda-solar');
  assert.equal(before.kind, 'archive');
  const after = run({ ...options, items: { ...existing, 'thanda-solar': [{ ...existing['thanda-solar'][0], QuantityOnHand: 1 }] } }).find(r => r.company === 'thanda-solar');
  assert.notEqual(before.fingerprint, after.fingerprint);
  assert.notEqual(run()[0].fingerprint, run({ catalogue: [{ ...p, enduser_price_zar: { price: 1010 } }] })[0].fingerprint);
});

const soldItem = (company, sku = p.sku, cost = company === 'thanda-solar' ? 525 : 600, selling = 1000, changes = {}) => ({
  Code: sku, ItemID: `${company}-${sku}`, IsPurchased: true, IsSold: true, IsTrackedAsInventory: true,
  QuantityOnHand: 0, PurchaseDetails: { UnitPrice: cost }, SalesDetails: { UnitPrice: selling }, ...changes,
});
const sellingRows = options => run(options).filter(row => row.kind === 'selling');

test('voltage alone does not block prices on existing 120V-only items', () => {
  const catalogue = [{ ...p, description: 'Blue Smart charger 120V' }];
  const existing = { ...items, 'thanda-solar': [soldItem('thanda-solar', p.sku, 500, 1050)] };
  const rows = run({ catalogue, items: existing }).filter(row => row.company === 'thanda-solar');
  assert.deepEqual(rows.map(row => row.kind), ['price', 'selling']);
  assert.ok(rows.every(row => !row.reason && !row.reviewBlocker));
});

test('Orion sales-price drift remains actionable for both companies when purchase costs are already correct', () => {
  const orion = { ...p, sku: 'ORI121236120', description: 'Orion-Tr isolated converter', price: 2265.38,
    enduser_price_zar: { price: 4315 } };
  const existing = Object.fromEntries(Object.keys(items).map(company => [company,
    [soldItem(company, orion.sku, company === 'thanda-solar' ? 2265.38 : 2589, 4795.01)]]));
  const before = structuredClone(existing);
  const rows = run({ catalogue: [orion], items: existing });
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.kind, 'selling');
    assert.equal(row.previous, 4795.01);
    assert.equal(row.expectedSalesPrice, 4795.01);
    assert.equal(row.proposed, 4315, 'explicit supplier list wins over cost / 0.525 rounding');
    assert.equal(row.listSource, 'eorder');
    assert.equal(row.reviewBlocker, null);
    assert.equal(row.reason, null);
    assert.equal(needsAttention(row), true);
  }
  assert.deepEqual(existing, before, 'comparison does not update Xero prices or stock');
});

test('selling comparisons show increases, decreases and known zero independently from cost changes', () => {
  for (const previous of [900, 1100, 0]) {
    const existing = { ...items, 'thanda-solar': [soldItem('thanda-solar', p.sku, 400, previous)] };
    const rows = run({ items: existing }).filter(row => row.company === 'thanda-solar');
    assert.deepEqual(rows.map(row => row.kind), ['price', 'selling']);
    assert.equal(rows[0].previous, 400);
    assert.equal(rows[0].proposed, 525);
    assert.equal(rows[1].previous, previous);
    assert.equal(rows[1].proposed, 1000);
    assert.equal(rows[1].reviewBlocker, null);
    assert.notEqual(rows[0].fingerprint, rows[1].fingerprint);
  }
  const existing = { ...items, 'thanda-solar': [soldItem('thanda-solar')] };
  assert.deepEqual(sellingRows({ items: existing }), []);
});

test('matching selling prices stay out of the price queue even when eligibility is under review', () => {
  const catalogue = [advisoryProduct];
  const companyRows = previous => run({ catalogue, items: { ...items, 'thanda-solar': [soldItem('thanda-solar', p.sku, 525, previous)] } })
    .filter(row => row.company === 'thanda-solar');
  const matching = companyRows(1000);
  assert.deepEqual(matching.map(row => row.kind), ['review']);
  assert.match(matching[0].reason, /Solar home system/);
  assert.equal(catalogueCounts(matching)['thanda-solar'].selling, 0);

  const difference = companyRows(999.99).find(row => row.kind === 'selling');
  assert.equal(difference.previous, 999.99);
  assert.equal(difference.proposed, 1000);
  assert.match(difference.reviewBlocker, /Solar home system/);
});

test('selling comparison rejects unknown configuration without inferring zero or enabling sales', () => {
  for (const change of [{ IsSold: false }, { IsSold: null }, { IsSold: undefined }, { ItemID: null }, { ItemID: ' ' }]) {
    const rows = sellingRows({ items: { ...items, 'thanda-solar': [soldItem('thanda-solar', p.sku, 525, 1100, change)] } });
    assert.equal(rows.length, 1);
    assert.ok(rows[0].reviewBlocker);
    assert.equal(rows[0].reason, rows[0].reviewBlocker);
  }
  for (const previous of [undefined, null, '', ' ', true, false, [], {}, NaN, Infinity, -1, '1e3', '0x10', '12.1234', '12.12345', 10_000_000]) {
    const row = sellingRows({ items: { ...items, 'thanda-solar': [soldItem('thanda-solar', p.sku, 525, 1000, { SalesDetails: { UnitPrice: previous } })] } })[0];
    assert.equal(row.previous, null, String(previous));
    assert.equal(row.expectedSalesPrice, null);
    assert.match(row.reviewBlocker, /selling price is unavailable or invalid/);
  }
  for (const supplied of [0, -1, 'invalid', true]) {
    const row = sellingRows({ catalogue: [{ ...p, enduser_price_zar: { price: supplied } }],
      items: { ...items, 'thanda-solar': [soldItem('thanda-solar', p.sku, 525, 1100)] } })[0];
    assert.equal(row.proposed, null);
    assert.ok(row.reviewBlocker);
  }
});

test('selling approvals bind only to company, literal SKU, item identity and reviewed before/after prices', () => {
  const existing = { ...items, 'thanda-solar': [soldItem('thanda-solar', p.sku, 400, 1100)] };
  const before = sellingRows({ items: existing })[0];
  const refreshed = sellingRows({ items: { ...existing, 'thanda-solar': [{ ...existing['thanda-solar'][0],
    QuantityOnHand: 8, PurchaseDetails: { UnitPrice: 401 } }] },
  catalogue: [{ ...p, description: 'Updated description', price: 526, all_stock_by_warehouse: { af_sa_inzuzo: 9 } }],
  successions: [{ predecessor_sku: 'PMP482305010', successor_sku: p.sku }],
  observedAt: new Date(now + 1000).toISOString() })[0];
  assert.equal(before.fingerprint, refreshed.fingerprint);
  assert.equal(changeSignature([before]), changeSignature([refreshed]));
  for (const patch of [{ ItemID: 'another-item' }, { SalesDetails: { UnitPrice: 1101 } }]) {
    const changed = sellingRows({ items: { ...existing, 'thanda-solar': [{ ...existing['thanda-solar'][0], ...patch }] } })[0];
    assert.notEqual(before.fingerprint, changed.fingerprint);
  }
  assert.notEqual(before.fingerprint, sellingRows({ items: existing,
    catalogue: [{ ...p, enduser_price_zar: { price: 1001 } }] })[0].fingerprint);
  const otherCompany = sellingRows({ items: { ...items, 'sensible-solar': [soldItem('sensible-solar', p.sku, 600, 1100)] } })[0];
  assert.notEqual(before.fingerprint, otherCompany.fingerprint);
});

test('selling prices never migrate from a predecessor or retail alias and retired rows have no selling update', () => {
  const old = 'PMP482305010';
  const retail = `${p.sku}R`;
  const successions = [{ predecessor_sku: old, successor_sku: p.sku }];
  const existing = { ...items, 'thanda-solar': [soldItem('thanda-solar', old, 525, 3000),
    soldItem('thanda-solar', p.sku, 525, 1100), soldItem('thanda-solar', retail, 525, 1200)] };
  const rows = run({ items: existing, successions, catalogue: [{ ...p, sku: old, stock_quantity: 0 }, p, { ...p, sku: retail }] });
  assert.equal(rows.find(row => row.company === 'thanda-solar' && row.sku === old).kind, 'archive');
  assert.deepEqual(rows.filter(row => row.kind === 'selling').map(row => [row.sku, row.previous]), [[p.sku, 1100], [retail, 1200]]);
  const aliasOnly = { ...items, 'thanda-solar': [soldItem('thanda-solar', retail, 525, 1200)] };
  assert.deepEqual(sellingRows({ items: aliasOnly }), []);
});

test('literal company stock is numeric and its inventory-tracking status stays separate', () => {
  for (const [raw, expected] of [[0, 0], ['0', 0], ['0.0000', 0], [1.5, 1.5], [-1, -1], [false, null], [true, null], ['', null], [' ', null], [null, null], [undefined, null], ['0x0', null], ['0e0', null]]) {
    const existing = { ...items, 'thanda-solar': [soldItem('thanda-solar', p.sku, 400, 1000, { QuantityOnHand: raw })] };
    const row = run({ items: existing }).find(candidate => candidate.company === 'thanda-solar');
    assert.equal(row.stock, expected, String(raw));
    assert.equal(row.stockTracked, true);
  }
  for (const [raw, expected] of [[true, true], [false, false], [null, null], [undefined, null], ['true', null]]) {
    const existing = { ...items, 'thanda-solar': [soldItem('thanda-solar', p.sku, 400, 1000, { IsTrackedAsInventory: raw })] };
    const row = run({ items: existing }).find(candidate => candidate.company === 'thanda-solar');
    assert.equal(row.stock, 0);
    assert.equal(row.stockTracked, expected);
  }
});

test('a completed archive review cannot hide later positive, unknown or untracked stock', () => {
  const row = { kind: 'archive', company: 'thanda-solar', sku: 'PMP482305010', eligibleForArchiveReview: true,
    itemId: 'original-item', stock: 0, stockTracked: true };
  const history = { [row.sku]: { retiredSince: '2026-11-25T08:00:00Z' } };
  const completed = [{ company: row.company, sku: row.sku, completed_at: '2026-11-26T08:00:00Z' }];
  assert.equal(archiveCompletionRecorded(row, history, completed), true);
  for (const change of [{ stock: 1 }, { stock: null }, { stock: -1 }, { stock: '0' }, { stockTracked: false },
    { stockTracked: null }, { eligibleForArchiveReview: false }, { itemId: null }]) {
    assert.equal(archiveCompletionRecorded({ ...row, ...change }, history, completed), false);
  }
  assert.equal(archiveCompletionRecorded(row, { [row.sku]: {} }, completed), false);
  assert.equal(archiveCompletionRecorded({ ...row, company: 'sensible-solar' }, history, completed), false);
});
