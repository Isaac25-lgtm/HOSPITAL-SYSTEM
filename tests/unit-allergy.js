// The allergy reminder's comparison (edge/addons/public/vipers.js), on its own: which pairs warn, which must stay quiet.
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'edge/addons/public/vipers.js'), 'utf8');
const a = src.indexOf('  var ALLERGY_GROUPS = ['), z = src.indexOf("  var known = { id: ''");
const f = new Function(src.slice(a, z) + '\nreturn allergyConflict;')(); let bad = 0;
const t = (al, d, want) => { const c = f(al, d), got = c ? (c.strong ? 'stop' : 'caution') : 'quiet'; if (got !== want) bad++; console.log(`${got === want ? 'PASS' : 'FAIL'} | ${al} + ${d}: ${want}${got === want ? '' : ', got ' + got}`); };
t('Penicillins [Drug]', 'Amoxicillin 500 mg (Oral capsule)', 'stop'); t('Penicillins [Drug]', 'Amoxicillin 500 mg + Clavulanic acid 125 mg (Tablet)', 'stop'); t('Amoxicillin', 'Ampicillin 500 mg', 'stop');
t('Penicillins [Drug]', 'Ceftriaxone 1 g', 'caution'); t('Cephalosporins', 'Cefixime 200 mg', 'stop'); t('Ceftriaxone', 'Benzylpenicillin 1 MU', 'caution');
t('Penicillins [Drug]', 'Paracetamol 500 mg', 'quiet'); t('Penicillins [Drug]', 'Artemether 20 mg + Lumefantrine 120 mg (Tablet)', 'quiet');
t('Sulfonamides', 'Sulfamethoxazole 400 mg + Trimethoprim 80 mg', 'stop'); t('Sulfa drugs', 'Co-trimoxazole 480 mg', 'stop'); t('Sulfonamides', 'Zinc sulphate 20 mg', 'quiet'); t('Sulfa drugs', 'Ferrous sulfate 200 mg', 'quiet'); t('Sulphonamides', 'Morphine sulphate 10 mg', 'quiet');
t('Aspirin', 'Ibuprofen 400 mg', 'stop'); t('NSAIDs', 'Diclofenac 50 mg', 'stop'); t('Aspirin', 'Paracetamol 500 mg', 'quiet');
t('Codeine', 'Morphine 10 mg/ml', 'stop'); t('Erythromycin', 'Azithromycin 500 mg', 'stop'); t('Erythromycin', 'Gentamicin 80 mg', 'quiet'); t('Doxycycline', 'Tetracycline eye ointment', 'stop'); t('Ciprofloxacin', 'Levofloxacin 500 mg', 'stop');
t('Metronidazole', 'Tinidazole 500 mg', 'stop'); t('Artesunate', 'Artemether 20 mg + Lumefantrine 120 mg', 'stop'); t('Quinine', 'Hydroxychloroquine 200 mg', 'stop'); t('Enalapril', 'Lisinopril 10 mg', 'stop');
t('Paracetamol', 'Paracetamol 500 mg', 'stop'); t('Carbamazepine', 'Carbamazepine 200 mg', 'stop'); t('Peanut', 'Paracetamol 500 mg', 'quiet'); t('Eggs', 'Omeprazole 20 mg', 'quiet'); t('Oral solution allergy', 'Salbutamol oral solution', 'quiet'); t('Latex', 'Folic acid 5 mg', 'quiet');
console.log(bad ? `RESULT: ${bad} failed` : 'ALL PASSED'); process.exit(bad ? 1 : 0);
