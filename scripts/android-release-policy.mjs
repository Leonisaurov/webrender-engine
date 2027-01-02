import assert from 'node:assert/strict';
import {ANDROID_RELEASE_BASELINE} from './android-release-baseline.mjs';
export const ANDROID_TEST_SIGNER_SHA256=ANDROID_RELEASE_BASELINE[1].feed.signerSha256;
export const LEGACY_ANDROID_FEED=ANDROID_RELEASE_BASELINE[0].feed;
const exactKeys=(object,keys)=>object&&typeof object==='object'&&!Array.isArray(object)&&Object.keys(object).sort().join(',')===[...keys].sort().join(',');
const hex=(s,n)=>typeof s==='string'&&new RegExp('^[0-9a-f]{'+n+'}$').test(s);
const positive=n=>Number.isSafeInteger(n)&&n>0;
const escape=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function validateAndroidFeed(feed,schema,installedVersion=0){
 const keys=['schema','package','versionCode','versionName','size','sha256','apk',...(schema===2?['signerSha256']:[])];
 if(!exactKeys(feed,keys)||![1,2].includes(schema)||feed.schema!==schema||feed.package!=='dev.aurora.browser'||!positive(feed.versionCode)||feed.versionCode<=installedVersion||typeof feed.versionName!=='string'||!/^0\.1\.[0-9]+$/.test(feed.versionName)||feed.versionName!=='0.1.'+(feed.versionCode-1)||!positive(feed.size)||feed.size>32*1024*1024||!hex(feed.sha256,64)||feed.apk!=='https://leonisaurov.github.io/webrender-engine/android/aurora-'+feed.versionCode+'.apk')throw Error('Android channel schema, version or immutable URL mismatch');
 if(schema===1&&!same(feed,LEGACY_ANDROID_FEED))throw Error('Retired signing cohort must stay pinned to original version 3');
 if(schema===2&&(feed.versionCode<=3||feed.signerSha256!==ANDROID_TEST_SIGNER_SHA256))throw Error('Unapproved Android signing cohort');
}
// Projection is data-only, deliberately NOT publication approval. A future
// verifier must authenticate exact Actions jobs/artifacts and APK payload,
// using this descriptor; JSON receipt fields alone are not trusted evidence.
export function projectReceipt(history,receipt){
 const old=history.at(-1).feed;
 const keys=['platform','versionCode','versionName','packageSize','packageSha256','signerSha256','sourceRevision','sourceTree','nativeRunId','nativeArtifactId','nativeArtifactSha256','unsignedApkSha256','migrationHeadSha','migrationRunId','migrationArtifactId','migrationArtifactSha256','previousPackageSha256','notes'];
 assert.ok(exactKeys(receipt,keys),'exact receipt schema');
 assert.equal(receipt.platform,'android');assert.equal(receipt.versionCode,old.versionCode+1);assert.equal(receipt.previousPackageSha256,old.sha256);
 for(const k of ['sourceRevision','sourceTree','migrationHeadSha'])assert.ok(hex(receipt[k],40),k);
 for(const k of ['packageSha256','signerSha256','nativeArtifactSha256','unsignedApkSha256','migrationArtifactSha256'])assert.ok(hex(receipt[k],64),k);
 for(const k of ['nativeRunId','nativeArtifactId','migrationRunId','migrationArtifactId'])assert.ok(positive(receipt[k]),k);
 assert.ok(typeof receipt.notes==='string'&&receipt.notes.length>0&&receipt.notes.length<=2048&&!/[\u0000-\u001f\u007f]/.test(receipt.notes),'bounded plain-text release notes');
 const feed={schema:2,package:'dev.aurora.browser',versionCode:receipt.versionCode,versionName:receipt.versionName,size:receipt.packageSize,sha256:receipt.packageSha256,signerSha256:receipt.signerSha256,apk:'https://leonisaurov.github.io/webrender-engine/android/aurora-'+receipt.versionCode+'.apk'};
 validateAndroidFeed(feed,2,old.versionCode);
 return Object.freeze({feed:Object.freeze(feed),notes:receipt.notes,sourceRevision:receipt.sourceRevision,migrationRunId:receipt.migrationRunId});
}
export const approvedAndroidHistory=()=>ANDROID_RELEASE_BASELINE;
// No new receipt is approved merely by being present in the checkout.
export function validateCurrentAndroidFeed(feed,history=approvedAndroidHistory()){
 const current=history.at(-1).feed;
 validateAndroidFeed(feed,2,current.versionCode-1);
 assert.deepEqual(feed,current,'current channel must match the independently approved exact APK');
}
export const canonicalFeed=feed=>JSON.stringify(feed,null,2)+'\n';
export function renderAndroidIndex(history=approvedAndroidHistory()){
 const current=history.at(-1),f=current.feed,cohort=history.slice(1,-1).reverse(),notes=history.filter(r=>r.notes).reverse(),v=f.versionName,n=f.versionCode;
 const versions=cohort.map(r=>r.feed.versionName);
 const from=cohort.map(r=>r.feed.versionName+' ('+r.feed.versionCode+')');
 const lines=['<!doctype html>','<html lang="es">','<head>','  <meta charset="utf-8">','  <meta name="viewport" content="width=device-width, initial-scale=1">','  <meta name="color-scheme" content="dark light">','  <title>Aurora Android · Canal experimental</title>','  <link rel="icon" href="../favicon.svg">','</head>','<body>','  <main>','    <h1>Aurora Android</h1>','    <p id="android-release-version">Canal experimental · versión '+v+' ('+n+') · ARM64 y x86_64</p>','    <p><a id="android-migration-apk" href="aurora-'+n+'.apk" download>Descargar Aurora '+v+' (APK actual)</a></p>','    <h2>Actualizar desde '+from.slice(0,-1).join(', ')+' o '+from.at(-1)+'</h2>','    <p id="android-same-signer-update">Aurora '+v+' conserva la misma firma de pruebas de '+versions.slice(0,-1).join(', ')+' y '+versions.at(-1)+'. Puedes actualizar sin desinstalar y mantener tus datos. La verificación de actualización en el mismo lugar y conservación de preferencias se registra en las pruebas de migración firmada de Android. Consulta el <a href="update-v2.json">canal de actualizaciones experimental</a>. No se instala nada automáticamente: tú confirmas la instalación.</p>'];
 for(const r of notes){
  const latest=r===current;
  lines.push(latest?'    <h2>Novedades de '+r.feed.versionName+'</h2>':'    <details><summary>Novedades de '+r.feed.versionName+'</summary>');
  lines.push('    <p id="android-v'+r.feed.versionCode+'-notes">'+escape(r.notes)+'</p>'+(!latest&&r.feed.versionCode===8?'</details>':''));
  if(!latest&&r.feed.versionCode!==8)lines.push('    </details>');
 }
 lines.push('    <h2>Migrar desde 0.1.2 (3)</h2>','    <p id="android-migration-warning"><strong>La versión 0.1.2 usa una firma anterior incompatible.</strong> Primero haz una copia de tus datos importantes. Para pasar de esa firma a la actual debes desinstalar la aplicación anterior e instalar la APK actual manualmente. La desinstalación puede borrar tus datos locales.</p>','    <h2>Versiones anteriores</h2>');
 for(const r of cohort)lines.push('    <p><a id="android-v'+r.feed.versionCode+'-apk" href="aurora-'+r.feed.versionCode+'.apk" download>Descargar Aurora '+r.feed.versionName+' ('+r.feed.versionCode+')</a> · misma firma de pruebas que '+v+'.</p>');
 lines.push('    <p><a id="android-v3-apk" href="aurora-3.apk" download>Descargar Aurora 0.1.2 (3)</a> · <a href="update.json">canal anterior</a>, sin cambios.</p>');
 for(const r of notes){assert.ok(hex(r.sourceRevision,40)&&positive(r.migrationRunId));lines.push('    <p>Verificación '+r.feed.versionName+': <a id="android-v'+r.feed.versionCode+'-source" href="https://github.com/Leonisaurov/webrender-engine/commit/'+r.sourceRevision+'">fuente exacta</a> · <a id="android-v'+r.feed.versionCode+'-qualification" href="https://github.com/Leonisaurov/webrender-engine/actions/runs/'+r.migrationRunId+'">prueba de actualización firmada</a>. Versión de pruebas, no de producción.</p>');}
 lines.push('    <p><a href="../">← Comparador de Aurora</a> · <a href="../playground.html">Playground</a></p>','  </main>','</body>','</html>','');return lines.join('\n');
}
