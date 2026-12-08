# One-off generator of the starter definitions in the five data repos (2026-12-08). After the first run the repos
# are the source: edit their JSON files, not this script. Values are minor units (100 = 1 Lion), lev-level prices.
#   python tools/seed-data.py   (from cryptoAnarchy/; writes ../cryptoAnarchy-*/, never overwrites an existing file)
import json, os, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = {"collection": "seed", "by": "cryptoAnarchy 2026-12-08"}
R = lambda repo, i: {"repo": repo, "id": i}
written = 0


def w(rel, obj):
    global written
    path = os.path.join(ROOT, rel)
    if os.path.exists(path):
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(json.dumps(obj, ensure_ascii=False, indent=1) + '\n')
    written += 1


goods = [
    dict(id='good_tomatoes_kg', name='Tomatoes (kg)', category='food', unit='kg', ref_value=400, lifespan='short', expiry_days=10, labour_hours=0.2, tags=['vegetable', 'local']),
    dict(id='good_flour_kg', name='Flour (kg)', category='food', unit='kg', ref_value=180, lifespan='short', expiry_days=180, labour_hours=0.1),
    dict(id='good_bread_loaf', name='Bread loaf', category='food', unit='loaf', ref_value=250, lifespan='short', expiry_days=3, inputs=[{"def": R('goods', 'good_flour_kg'), "units": 0.5}], labour_hours=0.08),
    dict(id='good_honey_jar', name='Honey (jar, 800 g)', category='food', unit='jar', ref_value=1200, lifespan='short', expiry_days=730, labour_hours=0.8),
    dict(id='good_cheese_kg', name='White brine cheese (kg)', category='food', unit='kg', ref_value=1800, lifespan='short', expiry_days=60, labour_hours=1.2),
    dict(id='good_eggs_dozen', name='Eggs (dozen)', category='food', unit='dozen', ref_value=600, lifespan='short', expiry_days=28, labour_hours=0.3),
    dict(id='good_firewood_m3', name='Firewood (m3)', category='energy', unit='m3', ref_value=12000, lifespan='long', labour_hours=6),
    dict(id='good_steel_kg', name='Steel tube (kg)', category='raw_material', unit='kg', ref_value=350, lifespan='long', raw_material=True),
    dict(id='good_bicycle', name='Bicycle (hand built)', category='vehicles', unit='bicycle', ref_value=60000, lifespan='long', inputs=[{"def": R('goods', 'good_steel_kg'), "units": 12}], labour_hours=38),
    dict(id='good_wool_sweater', name='Wool sweater', category='clothing', unit='sweater', ref_value=8000, lifespan='long', labour_hours=5),
    dict(id='good_painting', name='Painting (original)', category='art', unit='painting', ref_value=50000, lifespan='long', labour_hours=30),
    dict(id='good_gold_g', name='Gold (gram)', category='raw_material', unit='g', ref_value=15000, lifespan='long', raw_material=True,
         text='Raw material. Paper section 6: large gold holdings mark the owner with the greedy Param; joining gold to the common pool is encouraged.'),
]
for g in goods:
    w(f'cryptoAnarchy-Goods/goods/{g["id"]}.json', {"schema": "ca.good/1", "id": g['id'], "name": g['name'], "version": "1.0.0", "gsp": "good", **{k: v for k, v in g.items() if k not in ('id', 'name')}, "source": SRC})

services = [
    dict(id='svc_haircut', name='Haircut', category='beauty', unit='session', ref_value=2000, duration_minutes=40, where='provider_site', skills=['hairdressing'], labour_hours=0.7),
    dict(id='svc_car_repair_hour', name='Car repair (hour)', category='repair', unit='hour', ref_value=3000, duration_minutes=60, where='provider_site', skills=['mechanic'], labour_hours=1),
    dict(id='svc_tutoring_hour', name='Tutoring (hour)', category='education', unit='hour', ref_value=2500, duration_minutes=60, where='remote', skills=['teaching'], labour_hours=1.2, social_service=True),
    dict(id='svc_elder_care_hour', name='Elder care (hour)', category='care', unit='hour', ref_value=1500, duration_minutes=60, where='on_site', skills=['care'], labour_hours=1, social_service=True),
    dict(id='svc_plumbing_job', name='Plumbing job', category='repair', unit='job', ref_value=8000, duration_minutes=150, where='on_site', skills=['plumbing'], labour_hours=2.5, cancellation_hours=24),
    dict(id='svc_software_hour', name='Software development (hour)', category='digital', unit='hour', ref_value=3500, duration_minutes=60, where='remote', skills=['programming'], labour_hours=1),
]
for s in services:
    w(f'cryptoAnarchy-Services/services/{s["id"]}.json', {"schema": "ca.service/1", "id": s['id'], "name": s['name'], "version": "1.0.0", "gsp": "service", "lifespan": "short", **{k: v for k, v in s.items() if k not in ('id', 'name')}, "source": SRC})

# Infrastructure — template: chaosD6 GameModels city_heart_relic (charge pool, zone, can_activate logic).
infra = [
    dict(id='infra_road_repair_km', name='Road repair (km)', gsp='good', domain='roads', unit='km', ref_value=15000000, scope='regional',
         budget={"capex": 15000000, "opex_month": 120000}, capacity={"max_capacity": 8000, "cost_per_use": 0, "cooldown_days": 0, "regen_delay_days": 365, "regen_amount": 0},
         zone={"radius_km": 30, "min_rating": 0}, governance={"proposal": "pool_spend", "min_votes": 10}, maintenance_days=365),
    dict(id='infra_district_police', name='District peace officer (month)', gsp='service', domain='police', unit='month', ref_value=230000, scope='local',
         budget={"capex": 0, "opex_month": 230000}, capacity={"max_capacity": 3000, "cost_per_use": 0, "cooldown_days": 0, "regen_delay_days": 30, "regen_amount": 3000},
         zone={"radius_km": 3, "min_rating": 0}, governance={"proposal": "officer_election", "min_votes": 10, "officer_role": "district_officer", "term_days": 365}, maintenance_days=30,
         text='Essay 3.5: like the old micro-district officer, but elected by the people who live in the district, for a term, and paid by the regional pool.'),
    dict(id='infra_clinic_visit', name='Community clinic visit', gsp='service', domain='healthcare', unit='visit', ref_value=3500, scope='local',
         budget={"capex": 40000000, "opex_month": 1800000}, capacity={"max_capacity": 45, "cost_per_use": 1, "cooldown_days": 0, "regen_delay_days": 1, "regen_amount": 45},
         zone={"radius_km": 15, "min_rating": 0}, governance={"proposal": "pool_spend", "min_votes": 10}, maintenance_days=180,
         logic={"can_use": {"cond": "is_member"}, "priority": {"cond": "urgent_or_elder"}}),
    dict(id='infra_water_well', name='Village water well', gsp='good', domain='water', unit='well', ref_value=2500000, scope='local',
         budget={"capex": 2500000, "opex_month": 8000}, capacity={"max_capacity": 200, "cost_per_use": 0, "cooldown_days": 0, "regen_delay_days": 1, "regen_amount": 200},
         zone={"radius_km": 2, "min_rating": 0}, governance={"proposal": "pool_spend", "min_votes": 10}, maintenance_days=365),
    dict(id='infra_militia_mandate', name='Temporary militia mandate', gsp='service', domain='militia', unit='mandate', ref_value=1, scope='regional',
         budget={"capex": 0, "opex_month": 0}, capacity={"max_capacity": 1, "cost_per_use": 1, "cooldown_days": 30, "regen_delay_days": 30, "regen_amount": 1},
         zone={"radius_km": 50, "min_rating": 60}, governance={"proposal": "militia_mandate", "min_votes": 30, "max_days": 14, "vault": "regional weapon tresor, opened only by a passed mandate"}, maintenance_days=30,
         text='Paper section 6 / discussion 1.4: a very temporary, voted authorisation of a militia with access to the weapon tresor, only against violence. It expires by itself.'),
]
for i in infra:
    w(f'cryptoAnarchy-Infrastructure/infrastructure/{i["id"]}.json', {"schema": "ca.infrastructure/1", "id": i['id'], "name": i['name'], "version": "1.0.0", "owner": "pool", "lifespan": "long", **{k: v for k, v in i.items() if k not in ('id', 'name')}, "source": SRC})

w('cryptoAnarchy-Industry/industries/ind_bicycles.json', {"schema": "ca.industry/1", "id": "ind_bicycles", "name": "Bicycles", "version": "1.0.0", "sector": "bicycles", "branch": "industry/bicycles",
  "factories": ["fac_bicycle_workshop"], "products": ["prod_city_bicycle"], "text": "Frames, wheels and assembly. A syndicate of the workshop's workers owns the factory (paper section 6).", "source": SRC})
w('cryptoAnarchy-Industry/factories/fac_bicycle_workshop.json', {"schema": "ca.factory/1", "id": "fac_bicycle_workshop", "name": "Bicycle workshop", "version": "1.0.0", "gsp": "good", "industry": "ind_bicycles",
  "unit": "workshop", "ref_value": 9000000, "lifespan": "long", "produces": [{"product": "prod_city_bicycle", "units": 10, "every_days": 7}], "inputs_per_cycle": [{"def": R('goods', 'good_steel_kg'), "units": 120}],
  "workers": {"min": 4, "roles": [{"role": "frame builder", "count": 2}, {"role": "wheel builder", "count": 1}, {"role": "assembler", "count": 1}]},
  "capacity": {"max_units_month": 45}, "ownership": {"kind": "syndicate", "shares_by": "rating"}, "energy_kwh_per_cycle": 240, "source": SRC})
w('cryptoAnarchy-Industry/products/prod_city_bicycle.json', {"schema": "ca.product/1", "id": "prod_city_bicycle", "name": "City bicycle", "version": "1.0.0", "gsp": "good", "industry": "ind_bicycles", "category": "vehicles",
  "unit": "bicycle", "ref_value": 45000, "lifespan": "long", "inputs": [{"def": R('goods', 'good_steel_kg'), "units": 12}], "labour_hours": 26, "source": SRC})
w('cryptoAnarchy-Industry/industries/ind_agriculture.json', {"schema": "ca.industry/1", "id": "ind_agriculture", "name": "Agriculture", "version": "1.0.0", "sector": "agriculture", "branch": "industry/agriculture",
  "factories": ["fac_greenhouse"], "products": ["prod_tomatoes_box"], "text": "Greenhouses, fields and orchards run as cooperatives.", "source": SRC})
w('cryptoAnarchy-Industry/factories/fac_greenhouse.json', {"schema": "ca.factory/1", "id": "fac_greenhouse", "name": "Greenhouse (1000 m2)", "version": "1.0.0", "gsp": "good", "industry": "ind_agriculture",
  "unit": "greenhouse", "ref_value": 6000000, "lifespan": "long", "produces": [{"product": "prod_tomatoes_box", "units": 120, "every_days": 7}],
  "workers": {"min": 3, "roles": [{"role": "grower", "count": 2}, {"role": "picker", "count": 1}]}, "capacity": {"max_units_month": 520}, "ownership": {"kind": "cooperative", "shares_by": "weight"}, "energy_kwh_per_cycle": 400, "source": SRC})
w('cryptoAnarchy-Industry/products/prod_tomatoes_box.json', {"schema": "ca.product/1", "id": "prod_tomatoes_box", "name": "Tomatoes (10 kg box)", "version": "1.0.0", "gsp": "good", "industry": "ind_agriculture", "category": "food",
  "unit": "box", "ref_value": 3600, "lifespan": "short", "expiry_days": 10, "labour_hours": 2, "source": SRC})

w('cryptoAnarchy-Projects/projects/prj_solar_roof.json', {"schema": "ca.project/1", "id": "prj_solar_roof", "name": "Solar roof for a block of flats", "version": "1.0.0", "gsp": "promise", "unit": "share", "ref_value": 50000, "lifespan": "long",
  "goal": "Neighbours back a 30 kW roof; each share is a promise of its part of the electricity the roof produces in its first year.",
  "promise": {"deliver_days": 120}, "funding": {"target": 4000000, "min_backers": 20, "unit_price": 50000},
  "party": {"max_party": 6, "roles": [{"role": "electrician", "count": 2, "share_pct": 50}, {"role": "roofer", "count": 2, "share_pct": 35}, {"role": "organiser", "count": 1, "share_pct": 15}]},
  "milestones": [{"name": "panels ordered", "days": 30}, {"name": "mounted", "days": 80}, {"name": "connected", "days": 110}], "scope": "local", "source": SRC})
w('cryptoAnarchy-Projects/projects/prj_community_bikes.json', {"schema": "ca.project/1", "id": "prj_community_bikes", "name": "Community bicycles", "version": "1.0.0", "gsp": "promise", "unit": "bicycle", "ref_value": 45000, "lifespan": "long",
  "goal": "Backers pre-pay city bicycles that the bicycle syndicate builds; each backer receives one bicycle.",
  "promise": {"deliver_days": 45, "delivers": R('industry', 'prod_city_bicycle')}, "funding": {"target": 900000, "min_backers": 10, "unit_price": 45000},
  "party": {"max_party": 4, "roles": [{"role": "frame builder", "count": 2, "share_pct": 60}, {"role": "assembler", "count": 1, "share_pct": 30}, {"role": "organiser", "count": 1, "share_pct": 10}]},
  "milestones": [{"name": "steel bought", "days": 7}, {"name": "first 10 built", "days": 30}], "scope": "regional", "source": SRC})
w('cryptoAnarchy-Projects/projects/prj_school_garden.json', {"schema": "ca.project/1", "id": "prj_school_garden", "name": "School garden", "version": "1.0.0", "gsp": "promise", "unit": "season", "ref_value": 20000, "lifespan": "short",
  "goal": "Parents and pupils build and tend a vegetable garden; backers get a share of the harvest.",
  "promise": {"deliver_days": 150, "delivers": R('goods', 'good_tomatoes_kg')}, "funding": {"target": 200000, "min_backers": 5, "unit_price": 20000},
  "party": {"max_party": 10, "roles": [{"role": "gardener", "count": 4, "share_pct": 70}, {"role": "teacher", "count": 1, "share_pct": 30}]}, "scope": "local", "social": True, "source": SRC})

conds = {"is_member": {"!!": {"var": "person.start_paid"}}, "trusted": {">=": [{"var": "person.ratings.score"}, 60]}}
for repo in ['cryptoAnarchy-Goods', 'cryptoAnarchy-Services', 'cryptoAnarchy-Industry', 'cryptoAnarchy-Projects', 'cryptoAnarchy-Infrastructure']:
    extra = {"urgent_or_elder": {"or": [{"var": "person.urgent"}, {">=": [{"var": "person.age"}, 70]}]}} if repo.endswith('Infrastructure') else {}
    w(f'{repo}/lib/conditions.json', {"schema": "ca.conditions/1", "conditions": {**conds, **extra}})
print(f'wrote {written} files under {ROOT}')
