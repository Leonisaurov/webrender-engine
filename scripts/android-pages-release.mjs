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
export const HISTORICAL_ANDROID_V4=Object.freeze({
  "schema": 2,
  "package": "dev.aurora.browser",
  "versionCode": 4,
  "versionName": "0.1.3",
  "size": 4757756,
  "sha256": "b59e693188cdfa5c9b23a6dd094a6ec58eb4d1dcd7224bd0680e23205a2ea930",
  "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
  "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-4.apk"
});
export const HISTORICAL_ANDROID_V5=Object.freeze({
  "schema": 2,
  "package": "dev.aurora.browser",
  "versionCode": 5,
  "versionName": "0.1.4",
  "size": 4786428,
  "sha256": "6958fd96b03bb45c3a59d2d49511367f4ad1f77234c1e07508eacb3bd60a25b8",
  "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
  "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-5.apk"
});
export const HISTORICAL_ANDROID_V6=Object.freeze({
  "schema": 2,
  "package": "dev.aurora.browser",
  "versionCode": 6,
  "versionName": "0.1.5",
  "size": 4790524,
  "sha256": "c6f9934d608d16079f879ad2d8617996a68f73a3c599b9cd471bcecea532a7d9",
  "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
  "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-6.apk"
});
export const HISTORICAL_ANDROID_V7=Object.freeze({
  "schema": 2,
  "package": "dev.aurora.browser",
  "versionCode": 7,
  "versionName": "0.1.6",
  "size": 4790524,
  "sha256": "c0355efe828bd27daf4e8c2f12aa9fc97f28aa91604047c68fb6979094a78f4e",
  "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
  "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-7.apk"
});
export const HISTORICAL_ANDROID_V8=Object.freeze({
  "schema": 2,
  "package": "dev.aurora.browser",
  "versionCode": 8,
  "versionName": "0.1.7",
  "size": 4798716,
  "sha256": "7086c4aac070b25ad384d7e75a18b4ba9bf01b75d1505d5856946f6002eec252",
  "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
  "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-8.apk"
});
export const HISTORICAL_ANDROID_V9=Object.freeze({
  "schema": 2,
  "package": "dev.aurora.browser",
  "versionCode": 9,
  "versionName": "0.1.8",
  "size": 4806908,
  "sha256": "496800e48f6d2c0256253320ebfb96996c58d7a23245992909dfe481287568a9",
  "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
  "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-9.apk"
});
export const HISTORICAL_ANDROID_V10=Object.freeze({
  "schema": 2,
  "package": "dev.aurora.browser",
  "versionCode": 10,
  "versionName": "0.1.9",
  "size": 4811004,
  "sha256": "68ea6f292172c73aa6131856c4a2bdc6481266f72bbb69d93e8bae8f3a85845b",
  "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
  "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-10.apk"
});
export const HISTORICAL_ANDROID_V11=Object.freeze({
  "schema": 2,
  "package": "dev.aurora.browser",
  "versionCode": 11,
  "versionName": "0.1.10",
  "size": 4815100,
  "sha256": "86c5ee3a59d665488c9d557f6f2f44e2ee24912e4ba679e09d9978ad1bc1c661",
  "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
  "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-11.apk"
});
export const CURRENT_ANDROID_FEED=Object.freeze({
  "schema": 2,
  "package": "dev.aurora.browser",
  "versionCode": 12,
  "versionName": "0.1.11",
  "size": 4827388,
  "sha256": "10b3a57a7557227c08c22d1b15416b6f9c8c6277c36e4c8fbf4d5d659ebccc17",
  "signerSha256": "58057dfb6f3c0e882a83175a8e1debf30eed1fad5dd4db2a3cd8abf42153f8df",
  "apk": "https://leonisaurov.github.io/webrender-engine/android/aurora-12.apk"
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
    if (Object.keys(feed).length !== Object.keys(CURRENT_ANDROID_FEED).length ||
        Object.keys(CURRENT_ANDROID_FEED).some(key=>!Object.prototype.hasOwnProperty.call(feed,key)) ||
        feed.versionCode <= LEGACY_ANDROID_FEED.versionCode || feed.signerSha256 !== ANDROID_TEST_SIGNER_SHA256) {
      throw new Error('New signing cohort requires its exact approved certificate and monotonic version');
    }
  } else throw new Error('Unsupported Android feed schema');
}
export function validateCurrentAndroidFeed(feed) {
  validateAndroidFeed(feed,2,HISTORICAL_ANDROID_V11.versionCode);
  if (Object.entries(CURRENT_ANDROID_FEED).some(([key,value])=>feed[key]!==value)) {
    throw new Error('Current test signing cohort must advertise the exact qualified version 12 release');
  }
}
async function verifyReleaseBytes(destination,feed) {
  const apk=await readFile(join(destination,'aurora-'+feed.versionCode+'.apk'));
  const sha=createHash('sha256').update(apk).digest('hex');
  if(apk.length!==feed.size||sha!==feed.sha256)throw new Error('Android APK byte count or SHA-256 mismatch');
  console.log('ANDROID_UPDATE_ASSET_BYTES_OK',feed.schema,feed.versionCode,apk.length,sha);
}
export async function copyAndroidReleaseAssets(source, destination) {
  await cp(source,destination,{recursive:true});
  const legacy=JSON.parse(await readFile(join(destination,'update.json'),'utf8'));
  const current=JSON.parse(await readFile(join(destination,'update-v2.json'),'utf8'));
  validateAndroidFeed(legacy,1);
  validateAndroidFeed(HISTORICAL_ANDROID_V4,2,legacy.versionCode);
  validateAndroidFeed(HISTORICAL_ANDROID_V5,2,HISTORICAL_ANDROID_V4.versionCode);
  validateAndroidFeed(HISTORICAL_ANDROID_V6,2,HISTORICAL_ANDROID_V5.versionCode);
  validateAndroidFeed(HISTORICAL_ANDROID_V7,2,HISTORICAL_ANDROID_V6.versionCode);
  validateAndroidFeed(HISTORICAL_ANDROID_V8,2,HISTORICAL_ANDROID_V7.versionCode);
  validateAndroidFeed(HISTORICAL_ANDROID_V9,2,HISTORICAL_ANDROID_V8.versionCode);
  validateAndroidFeed(HISTORICAL_ANDROID_V10,2,HISTORICAL_ANDROID_V9.versionCode);
  validateAndroidFeed(HISTORICAL_ANDROID_V11,2,HISTORICAL_ANDROID_V10.versionCode);
  validateCurrentAndroidFeed(current);
  // A newer feed cannot silently replace any previously published binary.
  for(const feed of [legacy,HISTORICAL_ANDROID_V4,HISTORICAL_ANDROID_V5,HISTORICAL_ANDROID_V6,HISTORICAL_ANDROID_V7,HISTORICAL_ANDROID_V8,HISTORICAL_ANDROID_V9,HISTORICAL_ANDROID_V10,HISTORICAL_ANDROID_V11,current]) await verifyReleaseBytes(destination,feed);
}
