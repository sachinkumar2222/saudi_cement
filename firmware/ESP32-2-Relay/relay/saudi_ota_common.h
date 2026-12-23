#pragma once
#include <WiFiClientSecure.h>
#include <HTTPUpdate.h>
#include <ctype.h>
#include "saudi_ota_config.h"

// Explicit-host, certificate-verified, HTTPS-only firmware update helper.
// The SHA-256 of the signed release image is preferable for production;
// this Arduino HTTPUpdate integration still uses an MD5 integrity field.
// TLS trust + exact host restriction protect transport; MD5 alone is not security.
static bool saudiOtaValidMd5(const char *s) {
  if (!s || strlen(s) != 32) return false;
  for (int i=0; i<32; ++i) if (!isxdigit((unsigned char)s[i])) return false;
  return true;
}
static bool saudiOtaValidate(const char *url, const char *md5, const char *version) {
  if (!SAUDI_OTA_ENABLED) { Serial.println("[OTA] disabled in config"); return false; }
  if (!SAUDI_OTA_HOST[0] || !url || !version || !version[0] || !saudiOtaValidMd5(md5)) {
    Serial.println("[OTA] rejected: host, version and 32-digit MD5 required"); return false;
  }
  String prefix = String("https://") + SAUDI_OTA_HOST + "/";
  if (!String(url).startsWith(prefix) || strstr(url, "#") || strstr(url, "@")) {
    Serial.println("[OTA] rejected: HTTPS URL must use approved OTA host"); return false;
  }
  return true;
}
static void saudiOtaApply(const char *url, const char *md5, const char *version,
                          void (*safeStop)(),
                          void (*report)(const char*,int,const char*)) {
  if (!saudiOtaValidate(url,md5,version)) {
    report("FAILED",0,"OTA disabled or invalid trusted URL/checksum"); return;
  }
  if (WiFi.status()!=WL_CONNECTED) { report("FAILED",0,"Wi-Fi unavailable"); return; }
  safeStop();  // only after validating request; no gates/relays during flash
  report("INITIATED",0,"Outputs secured; starting HTTPS firmware update");
  WiFiClientSecure otaTls;
  otaTls.setCACert(SAUDI_HIVEMQ_CA_CERT);
  httpUpdate.setMD5sum(md5);
  httpUpdate.rebootOnUpdate(false);
  report("DOWNLOADING",5,"HTTPS firmware download starting");
  t_httpUpdate_return result=httpUpdate.update(otaTls,String(url));
  if (result==HTTP_UPDATE_OK) {
    report("VERIFIED",100,"Firmware downloaded and verified; rebooting");
    delay(300); ESP.restart();
  } else if (result==HTTP_UPDATE_NO_UPDATES) {
    report("FAILED",0,"No firmware update available");
  } else {
    Serial.printf("[OTA] failed (%d): %s\n",httpUpdate.getLastError(),httpUpdate.getLastErrorString().c_str());
    report("FAILED",0,"Download or verification failed");
  }
}
