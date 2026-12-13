// Where each known GSP of the catalog belongs (user 2026-12-13: "Move all the known GSP into the right industry and
// Infrastructure direction branches list"): Infrastructure definitions go into an Infrastructure direction, every other
// one (goods, services, projects, machines and their products) into an Industry direction. CATEGORY: where a new
// definition of that category lands (a GSP defined in the ledger) until someone places it.
const A = 'Agro-Food', RM = 'RawMaterials', EU = 'Energy-Utilities', MF = 'Manufacturing', CO = 'Construction', TL = 'Trade-Logistics', HC = 'HealthCare', CG = 'Comms-Governance';
const at = (g, d) => `${g}/${d}`;
const CROPS = at(A, 'Crops'), LIVE = at(A, 'Livestock'), PRES = at(A, 'Preservation'), FISH = at(A, 'Fisheries');
const MINE = at(RM, 'Mining'), FOREST = at(RM, 'Forestry'), METAL = at(RM, 'Metallurgy'), CHEM = at(RM, 'Chemicals');
const POWER = at(EU, 'Power Grid'), FUEL = at(EU, 'Fuels'), WATER = at(EU, 'Waterworks');
const TOOL = at(MF, 'Tooling'), TEXT = at(MF, 'Textiles'), MAT = at(MF, 'Materials'), SALV = at(MF, 'Salvage');
const CIVIL = at(CO, 'Civil Works'), BUILD = at(CO, 'Buildings');
const FREIGHT = at(TL, 'Freight'), CLEAR = at(TL, 'Clearinghouses'), WARE = at(TL, 'Warehousing');
const CLINIC = at(HC, 'Clinics'), PHARMA = at(HC, 'Pharma'), CARE = at(HC, 'PersonalCare');
const LEDG = at(CG, 'Ledgers'), GUILD = at(CG, 'Guilds'), ARCH = at(CG, 'Archives'), ASSEM = at(CG, 'Assemblies');

export const PLACE = {
  // goods
  good_aluminium_kg: METAL, good_apples_kg: CROPS, good_backpack: TEXT, good_beans_kg: CROPS, good_beef_kg: LIVE, good_beer_bottle: PRES,
  good_bicycle: TOOL, good_bread_loaf: PRES, good_butter_250g: LIVE, good_candles_pack: FUEL, good_chair: BUILD, good_cheese_kg: LIVE,
  good_chicken_kg: LIVE, good_cleaning_kit: CHEM, good_coffee_250g: CROPS, good_compost_kg: WATER, good_copper_kg: METAL, good_eggs_dozen: LIVE,
  good_firewood_m3: FOREST, good_fish_kg: FISH, good_flour_kg: PRES, good_fruit_kg: CROPS, good_garden_spade: TOOL, good_gold_g: MINE,
  good_hammer: TOOL, good_honey_jar: LIVE, good_household_kit: CLEAR, good_jam_jar: PRES, good_jeans: TEXT, good_juice_l: PRES,
  good_kitchen_knife: TOOL, good_led_bulb: SALV, good_lithium_kg: MINE, good_milk_l: LIVE, good_mineral_water_l: WATER, good_notebook: ARCH,
  good_olive_oil_l: CROPS, good_onions_kg: CROPS, good_otc_medicine_pack: PHARMA, good_painting: ARCH, good_pasta_500g: PRES,
  good_personal_care_kit: CARE, good_phone_charger: SALV, good_pickles_jar: PRES, good_plastic_kg: SALV, good_pork_kg: LIVE,
  good_potatoes_kg: CROPS, good_pottery_mug: MAT, good_rice_kg: CROPS, good_rubber_kg: FOREST, good_seed_pack: CROPS, good_shelf: BUILD,
  good_shoes_pair: TEXT, good_silicon_kg: MINE, good_sneakers: TEXT, good_soap_bar: CARE, good_socks_pair: TEXT, good_solar_lamp: POWER,
  good_steel_kg: METAL, good_sunflower_oil_l: CROPS, good_table: BUILD, good_tea_pack: CROPS, good_tomatoes_kg: CROPS, good_tshirt: TEXT,
  good_vegetables_kg: CROPS, good_vitamins_month: PHARMA, good_wheat_kg: CROPS, good_wine_bottle: PRES, good_winter_jacket: TEXT,
  good_wood_pellets_15kg: FUEL, good_wool_kg: LIVE, good_wool_sweater: TEXT, good_wool_yarn_kg: TEXT, good_yogurt_jar: LIVE,
  // services
  svc_apartment_rent_month: BUILD, svc_bike_repair: SALV, svc_broadband_month: LEDG, svc_cappuccino: PRES, svc_car_repair_hour: SALV,
  svc_carpentry_hour: BUILD, svc_casual_lunch: PRES, svc_catering_person: PRES, svc_childcare_hour: CARE, svc_cooking_class: GUILD,
  svc_craft_work_hour: GUILD, svc_dentist_checkup: CLINIC, svc_dinner_out: PRES, svc_elder_care_hour: CARE, svc_electrician_job: POWER,
  svc_gardening_hour: CROPS, svc_graphic_design_hour: ARCH, svc_gym_month: CARE, svc_haircut: CARE, svc_health_plan_month: CLINIC,
  svc_house_cleaning_hour: CARE, svc_it_support_hour: LEDG, svc_language_lesson: ARCH, svc_laundry_load: CARE, svc_legal_advice_hour: ASSEM,
  svc_manicure: CARE, svc_massage: CARE, svc_mobile_plan_month: LEDG, svc_moving_help_hour: FREIGHT, svc_music_lesson: GUILD,
  svc_night_watch: ASSEM, svc_painting_room: BUILD, svc_pet_care_day: LIVE, svc_photography_hour: ARCH, svc_physio_session: CLINIC,
  svc_plumbing_job: BUILD, svc_project_work_hour: BUILD, svc_shoe_repair: TEXT, svc_software_hour: LEDG, svc_streaming_month: LEDG,
  svc_tailoring_hour: TEXT, svc_taxi_ride: FREIGHT, svc_transit_pass_month: FREIGHT, svc_tutoring_hour: GUILD, svc_utilities_month: POWER,
  svc_van_delivery: FREIGHT, svc_web_page: LEDG,
  // machines (Industry) and their products
  fac_3d_printer: TOOL, fac_bicycle_parts: TOOL, fac_bicycle_workshop: TOOL, fac_bread_oven: PRES, fac_cnc_router: TOOL,
  fac_electronics_workshop: SALV, fac_fruit_press: PRES, fac_grain_mill: PRES, fac_greenhouse: CROPS, fac_honey_extractor: LIVE,
  fac_laser_cutter: TOOL, fac_pottery_kiln: MAT, fac_printing_press: ARCH, fac_sewing_machine: TEXT, fac_small_tractor: CROPS,
  fac_washing_machine: CARE, fac_welding_station: TOOL, fac_wood_lathe: TOOL,
  prod_3d_printer_hour: TOOL, prod_bicycle_assembly_hour: TOOL, prod_bike_brake_set: TOOL, prod_bike_fork: TOOL, prod_bike_frame: TOOL,
  prod_bike_inner_tube: TOOL, prod_bike_rim: TOOL, prod_bike_spoke_set: TOOL, prod_bike_tyre: TOOL, prod_bike_wheel: TOOL,
  prod_bread_oven_hour: PRES, prod_charger_housing: SALV, prod_circuit_board: SALV, prod_city_bicycle: TOOL, prod_cnc_router_hour: TOOL,
  prod_electronics_assembly_hour: SALV, prod_electronics_repair_hour: SALV, prod_fruit_press_hour: PRES, prod_grain_mill_hour: PRES,
  prod_greenhouse_shift: CROPS, prod_honey_extractor_hour: LIVE, prod_inverter: POWER, prod_laser_cutter_hour: TOOL, prod_li_battery: POWER,
  prod_pottery_kiln_hour: MAT, prod_printing_press_hour: ARCH, prod_sewing_machine_hour: TEXT, prod_small_tractor_hour: CROPS,
  prod_solar_cell: POWER, prod_solar_charger: POWER, prod_solar_panel: POWER, prod_solar_roof_kw: POWER, prod_tomatoes_box: CROPS,
  prod_usb_cable: SALV, prod_washing_machine_hour: CARE, prod_welding_station_hour: TOOL, prod_wood_lathe_hour: TOOL,
  // projects
  prj_community_bikes: FREIGHT, prj_school_garden: CROPS, prj_solar_roof: POWER,
  // infrastructure obligations
  infra_building_hour: BUILD, infra_childcare_duty_hour: GUILD, infra_cleanup_campaign_hour: CIVIL, infra_clinic_support_hour: CLINIC,
  infra_clinic_visit: CLINIC, infra_clinic_volunteer_hour: CLINIC, infra_community_garden_hour: CROPS, infra_developer_contribution_m2: BUILD,
  infra_district_police: ASSEM, infra_elderly_home_help_hour: CARE, infra_food_bank_hour: WARE, infra_graffiti_removal_hour: BUILD,
  infra_green_restoration_m2: FOREST, infra_literacy_class_hour: ARCH, infra_militia_mandate: ASSEM, infra_park_upkeep_hour: BUILD,
  infra_pollution_control_unit: CHEM, infra_probono_expert_hour: GUILD, infra_public_cleaning_hour: BUILD, infra_public_repair_hour: CIVIL,
  infra_recycling_shift_hour: SALV, infra_repainting_hour: BUILD, infra_replanting_hour: FOREST, infra_road_repair_km: CIVIL,
  infra_road_work_hour: CIVIL, infra_school_kitchen_hour: GUILD, infra_school_upkeep_hour: GUILD, infra_senior_companion_hour: CARE,
  infra_shelter_help_hour: BUILD, infra_tree_planting_hour: FOREST, infra_tree_seeding_hour: FOREST, infra_tutoring_duty_hour: GUILD,
  infra_water_well: WATER,
};

export const CATEGORY = {
  'goods/food': PRES, 'goods/drink': PRES, 'goods/raw_material': MINE, 'goods/clothing': TEXT, 'goods/household': CLEAR, 'goods/tools': TOOL,
  'goods/electronics': SALV, 'goods/energy': POWER, 'goods/furniture': BUILD, 'goods/art': ARCH, 'goods/health': PHARMA, 'goods/education': ARCH,
  'goods/vehicles': TOOL,
  'services/housing': BUILD, 'services/repair': SALV, 'services/telecom': LEDG, 'services/digital': LEDG, 'services/hospitality': PRES,
  'services/food': PRES, 'services/construction': BUILD, 'services/care': CARE, 'services/creative': ARCH, 'services/fitness': CARE,
  'services/beauty': CARE, 'services/health': CLINIC, 'services/household': CARE, 'services/education': GUILD, 'services/legal': ASSEM,
  'services/transport': FREIGHT, 'services/security': ASSEM, 'services/utilities': POWER,
  'projects/food': CROPS, 'projects/energy': POWER, 'projects/mobility': FREIGHT,
  'infrastructure/community_work': CARE, 'infrastructure/greening': FOREST, 'infrastructure/repair_and_building': BUILD,
  'infrastructure/learning': GUILD, 'infrastructure/health_support': CLINIC, 'infrastructure/safety': ASSEM,
};

/** 'Group/Direction' of a catalog definition, or null. */
export const placeOf = (d) => PLACE[d.id] || CATEGORY[`${d.repo}/${d.category}`] || null;
