// Plessen Management System — Inventory: Starter item list, removal reasons and the page's shared state (loaded after the feature files)
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).
// ═══ CONSTANTS ═══
const RAW = [
  {reorder:"OK",sku:"",item:"Alcohol Preps Pad",quantity:37,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Tonopen Covers",quantity:3,price:0,par:"",category:"Supplies",vendor:"Premier",notes:""},
  {reorder:"OK",sku:"749507065005",item:"Kleenex",quantity:50,price:0,par:"",category:"Supplies",vendor:"ABC Supplies",notes:""},
  {reorder:"OK",sku:"",item:"Procedure Masks",quantity:42,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"0110665973020447",item:"Bandaids",quantity:3,price:0,par:"",category:"Supplies",vendor:"Ophthalmics",notes:""},
  {reorder:"OK",sku:"",item:"Contact Lens Cases",quantity:1,price:0,par:"",category:"Supplies",vendor:"Ophthalmics",notes:""},
  {reorder:"REORDER",sku:"",item:"Bandage Contact Lenses",quantity:0,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"738743242011",item:"Eye Wash",quantity:4,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"300650795159",item:"BSS",quantity:10,price:0,par:"",category:"Medications",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"084960809057",item:"Blood Sugar Test Strips (EasyTouch)",quantity:7,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"0100855683006081",item:"Ultrasound Gel",quantity:3,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Adult Slip in Shades",quantity:3,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"Child Slip in Shades",quantity:0,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Solarettes / Mydriatics",quantity:4,price:0,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Pill Envelopes",quantity:1,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"Dri-Guards",quantity:0,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Fluorescein Strips",quantity:1,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Non Sterile Gloves - Med",quantity:21,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"REORDER",sku:"815842022567",item:"Non Sterile Gloves - Lg",quantity:0,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Non Sterile Gloves - XL",quantity:13,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Sterile Gloves Size 8 Powder Free (Latex)",quantity:1,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"Sterile Gloves Size 8 Powder Free (Nitrile)",quantity:0,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Sterile Plain Drapes",quantity:5,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"0110665973006731",item:"Sterile Fenestrated Drapes",quantity:6,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"0110665973014507",item:"Sterile 4x4s",quantity:7,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"+H65810092492I",item:"Cotton Tip Applicators",quantity:6,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"0112686864050280",item:"Eye Pads",quantity:2,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"367618150177",item:"Betadine Solution 10%",quantity:2,price:15,par:"",category:"Medications",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"616784120126",item:"Povidone-Iodine Swabs",quantity:3,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"+H658100601526",item:"Non Sterile Cotton Tip Applicators",quantity:9,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"REORDER",sku:"-02520583",item:"Surgical Tape",quantity:0,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"AmbioDisk",quantity:4,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Skin Markers - Regular Tip",quantity:4,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Epi Pen",quantity:1,price:185,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Surgical Kits (Post Op)",quantity:100,price:0,par:"",category:"Supplies",vendor:"PinPoint Optics",notes:""},
  {reorder:"OK",sku:"",item:"Cautery Fine Tip - LO",quantity:4,price:0,par:"",category:"Equipment",vendor:"",notes:""},
  {reorder:"OK",sku:"308691056109",item:"Isopropyl Alcohol 70%",quantity:12,price:4,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"308694707107",item:"Hydrogen Peroxide 3%",quantity:3,price:3,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"015718103301",item:"Lid Scrubs",quantity:3,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"811877011408",item:"Covid Antigen Test",quantity:2,price:12,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"5708932500944",item:"Adhesive Remover Pads",quantity:7,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"REORDER",sku:"714196002570",item:"HypoChlorous Disinfecting Spray",quantity:0,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"020221260489",item:"Syringes 1ml",quantity:3,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"616784696126",item:"Needles 18g",quantity:8,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"0100304040002995",item:"Needles 27g 1/2\"",quantity:3,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"Cannula 27g",quantity:0,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"Cannula 25g",quantity:0,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Cannula 23g",quantity:7,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Suture 6-0 Nylon Black",quantity:3,price:22,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"01108487820109711725122710AAHE575",item:"Suture 8-0 Nylon Black",quantity:2,price:28,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"REORDER",sku:"",item:"Suture 4-0 PGA P-3",quantity:0,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"0110304040052249172906301024317609",item:"11 Blade (Box of 100)",quantity:7,price:35,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"0110304040052133172906301024317609",item:"15 Blade (Box of 100)",quantity:1,price:35,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Path Containers",quantity:2,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Culturettes",quantity:2,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"REORDER",sku:"SP132",item:"Swab Culturettes",quantity:0,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"01308458190000841729062010LS0624U",item:"Punctal Plug Micro 0.4mm",quantity:2,price:45,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"+$$806202409LS0919G+H",item:"Punctal Plug Mini 0.5mm",quantity:2,price:45,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"Punctal Plug Petite 0.6mm",quantity:0,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"01308458190002061729050210LS0524E",item:"Punctal Plug Small 0.8mm",quantity:2,price:45,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"FA Kits",quantity:0,price:0,par:"",category:"Supplies",vendor:"Ophthalmics",notes:""},
  {reorder:"OK",sku:"",item:"Winged Infusion Set 25g",quantity:50,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Ak Fluor 10% Fluorescein Injection",quantity:74,price:8,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Vomit Bags",quantity:3,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Tourniquet",quantity:3,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"092265850414",item:"Ammonia Inhalants",quantity:1,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"011070081200577010490881",item:"BioHazard Container 4 Quarts",quantity:1,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"370756193357",item:"Proparacaine/Tetracaine 0.5%",quantity:4,price:18,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"756641218051",item:"Altaflur",quantity:6,price:22,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Lidocaine 2% with Epinephrine",quantity:2,price:12,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"371351023100",item:"Lidocaine 2% w/o Epinephrine",quantity:3,price:10,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"305276004807",item:"Lidocaine Solution 4%",quantity:4,price:14,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"382584792015",item:"Lidocaine Gel Tube 3.5%",quantity:11,price:16,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"OK",sku:"",item:"Pilocarpine 2%",quantity:3,price:12,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"324208590645",item:"Tropicamide 0.5%",quantity:0,price:8,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Tropicamide 1%",quantity:8,price:8,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"REORDER",sku:"",item:"Tropi/Phen",quantity:0,price:0,par:"",category:"Medications",vendor:"Pine Pharmaceutical",notes:""},
  {reorder:"OK",sku:"",item:"Phenylephrine 2.5%",quantity:1,price:10,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"OK",sku:"",item:"Cyclopentolate 1%",quantity:4,price:12,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"REORDER",sku:"360505622610",item:"Atropine 1% - 2ml",quantity:0,price:9,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"OK",sku:"300650429153",item:"Systane",quantity:8,price:14,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"REORDER",sku:"300651431056",item:"Systane Ultra",quantity:0,price:18,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Refresh Gel Drops",quantity:8,price:12,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"Refresh Contacts",quantity:0,price:0,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"377790022155",item:"Goniosol/Goniovisc/Genteal",quantity:9,price:15,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"Genteal Gel",quantity:0,price:0,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"310119056110",item:"Boston Simplus",quantity:6,price:18,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"Boston Original",quantity:0,price:0,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"310119002384",item:"Contact Lens Saline Solution",quantity:61,price:6,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"300650363419",item:"Clear Eyes Contact Solution",quantity:10,price:8,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"361314547019",item:"Latanoprost 0.005%",quantity:0,price:22,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"361314227102",item:"Timolol Maleate 2%",quantity:2,price:15,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Apraclonidine 0.5%",quantity:2,price:18,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"361314143105",item:"Brimonidine 2%",quantity:3,price:16,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"361314019103",item:"Dorzolamide 2%",quantity:3,price:18,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"324208486108",item:"Dorzolamide Timolol 2%/2%",quantity:0,price:22,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Combigan",quantity:1,price:0,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"316729331012",item:"Acetazolamide 250mg",quantity:1,price:20,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"361314656056",item:"Ciprofloxacin 0.3%",quantity:0,price:12,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"Moxifloxacin 0.5%",quantity:0,price:20,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"REORDER",sku:"324208315101",item:"Polymyxin",quantity:0,price:12,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"370069131015",item:"Tobramycin 0.3%",quantity:0,price:15,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"REORDER",sku:"361314647252",item:"Tobramycin/Dexamethasone 0.3%/0.1%",quantity:0,price:18,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"361314637055",item:"Prednisolone 1%",quantity:5,price:14,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"REORDER",sku:"",item:"Ketorolac 0.5%",quantity:0,price:16,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"324208830604",item:"Maxitrol USP (Neo/Poly/Dexa)",quantity:1,price:24,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"OK",sku:"",item:"Erythromycin",quantity:2,price:10,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"324208785553",item:"Maxitrol Ung (Neo/Poly/Dexa)",quantity:0,price:24,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"OK",sku:"357896251017",item:"Tylenol",quantity:2,price:8,par:"",category:"Medications",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"349483114508",item:"Ibuprofen",quantity:1,price:8,par:"",category:"Medications",vendor:"Henry Schein",notes:""},
  {reorder:"REORDER",sku:"",item:"Aleve / Naproxen",quantity:0,price:8,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"021292004316",item:"Glucose Tablets",quantity:3,price:6,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"381483004151",item:"Avastin",quantity:39,price:60,par:"",category:"Medications",vendor:"Pine Pharmaceutical",notes:""},
  {reorder:"REORDER",sku:"",item:"Lucentis 0.3mg PFS",quantity:0,price:1950,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Lucentis 0.5mg",quantity:2,price:2100,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"361755005024",item:"Eylea 2mg SDV",quantity:0,price:1850,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"361755005017",item:"Eylea 2mg PFS",quantity:35,price:1850,par:"",category:"Medications",vendor:"Besse Pharmaceuticals",notes:""},
  {reorder:"REORDER",sku:"361755050017",item:"Eylea HD 8mg SDV",quantity:0,price:2200,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"",item:"Durysta",quantity:0,price:3400,par:"",category:"Medications",vendor:"Allergan",notes:""},
  {reorder:"OK",sku:"",item:"Ozurdex",quantity:2,price:1200,par:"",category:"Medications",vendor:"Allergan",notes:""},
  {reorder:"REORDER",sku:"0110300030293289",item:"Kenalog 40mg - 1ml",quantity:0,price:35,par:"",category:"Medications",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Natacyn 1%",quantity:1,price:320,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"REORDER",sku:"0110304096534010",item:"Vancomycin 500mg",quantity:0,price:45,par:"",category:"Medications",vendor:"Ophthalmics",notes:""},
  {reorder:"REORDER",sku:"350242096065",item:"Vabysmo",quantity:0,price:2400,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"REORDER",sku:"380651839052",item:"Viscoat",quantity:0,price:180,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"360505614202",item:"Cefazolin 500mg",quantity:10,price:18,par:"",category:"Medications",vendor:"Henry Schein",notes:""},
  {reorder:"REORDER",sku:"",item:"Botox",quantity:0,price:850,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"PF Sodium Chloride 0.9%",quantity:8,price:4,par:"",category:"Medications",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Sterile Water for Injection",quantity:1,price:3,par:"",category:"Medications",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Lid Speculum with Lock",quantity:13,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Lid Speculum without Lock",quantity:10,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Child Speculum",quantity:15,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Curved Tying Forceps",quantity:17,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Wescott Suture Scissors",quantity:12,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Caliper",quantity:9,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Forceps (0.12)",quantity:7,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Chalazion Curette",quantity:6,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Punctal Dilator",quantity:6,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Chalazion Clamp (Sm)",quantity:7,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Chalazion Clamp (Md)",quantity:4,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Chalazion Clamp (Lg)",quantity:2,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Vanna Scissors",quantity:11,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Burr",quantity:15,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"REORDER",sku:"",item:"Eye Dressing Forceps",quantity:0,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Iris Forceps",quantity:9,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Beaver Blade Handle",quantity:8,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Mosquito Clamp",quantity:5,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Tenotomy Scissors",quantity:8,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Needle Holder Without Lock",quantity:13,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Lacrimal Probe 0+00",quantity:1,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Lacrimal Probe 5+6",quantity:1,price:0,par:"",category:"Instruments",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Sterilization Pouches (SM)",quantity:3,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Sterilization Pouches (MD)",quantity:3,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Sterilization Pouches (LG)",quantity:4,price:0,par:"",category:"Supplies",vendor:"Henry Schein",notes:""},
  {reorder:"OK",sku:"",item:"Surgical Milk",quantity:9,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Distilled Water",quantity:4,price:0,par:"",category:"Supplies",vendor:"MM",notes:""},
  {reorder:"OK",sku:"",item:"Instrument Cleaner",quantity:1,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Speedy Clean (Autoclave Cleaner)",quantity:3,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Disinfecting Wipes",quantity:7,price:0,par:"",category:"Supplies",vendor:"MM",notes:""},
  {reorder:"OK",sku:"",item:"Hand Sanitizer",quantity:6,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Bathroom Hand Soap",quantity:22,price:0,par:"",category:"Supplies",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Micro Pulse Laser",quantity:1,price:0,par:"",category:"Equipment",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Micro Pulse Laser Probes",quantity:10,price:0,par:"",category:"Equipment",vendor:"",notes:""},
  {reorder:"OK",sku:"",item:"Tonopen Avia Battery",quantity:5,price:0,par:"",category:"Equipment",vendor:"Premier",notes:""},
  {reorder:"REORDER",sku:"",item:"AA Batteries",quantity:0,price:0,par:"",category:"Supplies",vendor:"",notes:""},
];

const REMOVAL_REASONS = {
  used_patient:'Used for patient', in_use:'In use / being administered',
  expired:'Expired', contaminated:'Contaminated / non-sterile',
  shared_stt:'Shared with STT', shared_oog:'Shared with OOG',
  damaged:'Damaged / compromised', recalled:'Product recall', other_remove:'Other'
};

// ═══ STATE ═══
// Arrays pre-initialized above Firebase block - just alias them
var inventory=window.inventory;
var changeLog=window.changeLog;
var transactions=window.transactions;
let filtered=[];
let currentPage=1, perPage=50, sortCol='item', sortDir=1;
let editId=null, deleteId=null, editLotItemId=null, editLotIdx=null;
let selectedIds=new Set();
let trendDays=7, rsFilter='all', exDays=30;
let _rsShown=[],_exShown=[],_ovRows=[];   // last lists shown in Analytics (used by Excel export)
let aCharts={}, camStream=null, camOn=false, scanTO=null;
// Transaction modal state
let txMode='add', txSelectedItem=null, txSearchTerm='', txPathBSku='';
// Item modal tag state
let fSkus=[], fLots=[], txNewSkus=[];
// ── ROLE / AUTH STATE ──
let currentRole=null;   // 'admin' or 'tech'
let currentTech=null;   // {name, pin, badgeId, pinHash} for logged-in tech
let appConfig={techs:[]};  // loaded from Firestore (tech PINs only — admin has no PIN)
let verifyContext=null; // pending removal after verification
let verifyMode='pin';   // 'pin' or 'scan'
let txCamStream=null;   // camera stream inside tx modal
// Scan debounce
let lastScanTime=0;
let _scanLocked=false;
const SCAN_COOLDOWN=2500;
// ── PIN LOCKOUT ──
const PIN_MAX_ATTEMPTS=3;
const PIN_LOCKOUT_BASE_MS=60000; // 60 seconds base
let verifyAttempts=0;      // wrong attempts on verify screen
let verifyLockedUntil=0;
let verifyLockoutCount=0;  // how many times locked out on verify
