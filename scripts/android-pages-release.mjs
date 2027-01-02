import { createHash } from 'node:crypto';
import { cp, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import {ANDROID_RELEASE_BASELINE} from './android-release-baseline.mjs';
import {approvedAndroidHistory,canonicalFeed,renderAndroidIndex,validateAndroidFeed,validateCurrentAndroidFeed} from './android-release-policy.mjs';
export {ANDROID_TEST_SIGNER_SHA256,LEGACY_ANDROID_FEED,validateAndroidFeed,validateCurrentAndroidFeed} from './android-release-policy.mjs';
export const HISTORICAL_ANDROID_V4=ANDROID_RELEASE_BASELINE[1].feed;
export const HISTORICAL_ANDROID_V5=ANDROID_RELEASE_BASELINE[2].feed;
export const HISTORICAL_ANDROID_V6=ANDROID_RELEASE_BASELINE[3].feed;
export const HISTORICAL_ANDROID_V7=ANDROID_RELEASE_BASELINE[4].feed;
export const HISTORICAL_ANDROID_V8=ANDROID_RELEASE_BASELINE[5].feed;
export const HISTORICAL_ANDROID_V9=ANDROID_RELEASE_BASELINE[6].feed;
export const HISTORICAL_ANDROID_V10=ANDROID_RELEASE_BASELINE[7].feed;
export async function validateAndroidReleaseAssets(folder){
 const history=approvedAndroidHistory();
 const legacy=JSON.parse(await readFile(join(folder,'update.json'),'utf8'));
 const currentText=await readFile(join(folder,'update-v2.json'),'utf8');
 const current=JSON.parse(currentText);
 validateAndroidFeed(legacy,1);validateCurrentAndroidFeed(current);
 assert.equal(currentText,canonicalFeed(current),'noncanonical update channel');
 assert.equal(await readFile(join(folder,'index.html'),'utf8'),renderAndroidIndex(history),'noncanonical distribution index');
 const expected=['update.json','update-v2.json','index.html',...history.map(r=>'aurora-'+r.feed.versionCode+'.apk')].sort();
 assert.deepEqual((await readdir(folder)).sort(),expected,'unexpected distribution asset');
 let prev=0;
 for(const {feed} of history){validateAndroidFeed(feed,feed.schema,prev);prev=feed.versionCode;
  const apk=await readFile(join(folder,'aurora-'+feed.versionCode+'.apk'));
  const sha=createHash('sha256').update(apk).digest('hex');
  if(apk.length!==feed.size||sha!==feed.sha256)throw Error('Android APK byte count or SHA-256 mismatch');
  console.log('ANDROID_UPDATE_ASSET_BYTES_OK',feed.schema,feed.versionCode,apk.length,sha);
 }
}
export async function copyAndroidReleaseAssets(source,destination){await validateAndroidReleaseAssets(source);await cp(source,destination,{recursive:true});await validateAndroidReleaseAssets(destination);}
