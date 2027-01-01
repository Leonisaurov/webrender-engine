import { createHash } from 'node:crypto';
import { cp, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const LEGACY_ANDROID_FEED=Object.freeze({
  "schema": 1,
  "package": "dev.aurora.browser",
  "versionCode": 3,
  "versionName": "0.1.2",
  "size": 4741285,
  "sha256": "3cba1b83bcf5cc6963315b7f414b330a3054c76494bb15dbe76b22e26436a676",
  "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-3.apk"
});
export const ANDROID_TEST_SIGNER_SHA256='58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df';
export function validateAndroidFeed(feed, schema, installedVersion=0) {
  const url = new URL(feed.apk);
  if (feed.schema !== schema || feed.package !== 'dev.aurora.browser' ||
      !Number.isSafeInteger(feed.versionCode) || feed.versionCode <= installedVersion ||
      typeof feed.versionName !== 'string' || !feed.versionName ||
      !Number.isSafeInteger(feed.size) || feed.size < 1 || feed.size > 32 * 1024 * 1024 ||
      !/^[0-9a-f]{64}$/.test(feed.sha256) || url.protocol !== 'https:' ||
      url.host !== 'leonisaurov.github.io' || url.pathname !== '/webrender-engine/android/aurora-' + feed.versionCode + '.apk' ||
      url.search || url.hash || url.username || url.password) throw new Error('Android update feed failed schema, size, version or immutable URL validation');
  if (schema === 1) {
    if (Object.keys(feed).length !== Object.keys(LEGACY_ANDROID_FEED).length ||
        Object.entries(LEGACY_ANDROID_FEED).some(([key,value])=>feed[key] !== value)) {
      throw new Error('Retired signing cohort must stay pinned to the original version 3 release');
    }
  } else if (schema === 2) {
    if (feed.versionCode <= LEGACY_ANDROID_FEED.versionCode || feed.signerSha256 !== ANDROID_TEST_SIGNER_SHA256) {
      throw new Error('New signing cohort requires its exact approved certificate and monotonic version');
    }
  } else throw new Error('Unsupported Android feed schema');
}
export async function copyAndroidReleaseAssets(source, destination) {
  await cp(source,destination,{recursive:true});
  for (const [file,schema] of [['update.json',1],['update-v2.json',2]]) {
    const feed=JSON.parse(await readFile(join(destination,file),'utf8'));
    validateAndroidFeed(feed,schema);
    const apk=await readFile(join(destination,'aurora-'+feed.versionCode+'.apk'));
    const sha=createHash('sha256').update(apk).digest('hex');
    if(apk.length!==feed.size||sha!==feed.sha256)throw new Error('Android APK byte count or SHA-256 mismatch');
    console.log('ANDROID_UPDATE_ASSET_BYTES_OK',schema,feed.versionCode,apk.length,sha);
  }
}
