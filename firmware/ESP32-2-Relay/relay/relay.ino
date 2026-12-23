/* Saudi Cement Plant ESP32-2: Dubai relay/sensor mapping and operation preserved.
   13 active-low relay outputs; 3 DHT11; 1 vibration sensor.
   MQTT: local Saudi Mosquitto broker. Defaults to DHCP, not Dubai static IP.
   IMPORTANT: GPIO 2,4,5 are boot-strapping pins; check relay board boot behavior.
*/

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include "saudi_hivemq_config.h"
#include "saudi_ota_config.h"
#include "saudi_ota_common.h"
#include "saudi_esp2_secrets.h"
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <HTTPUpdate.h>
#include <esp_ota_ops.h>
#include <esp_system.h>

// ============================================================================
// ---------------------------- USER CONFIGURATION ---------------------------
// ============================================================================
constexpr char FIRMWARE_TITLE[]   = "esp2_relay_saudi";
constexpr char FIRMWARE_VERSION[] = "2.0.0-saudi";

// Credentials, broker and optional network/OTA settings are in saudi_esp2_secrets.h.
constexpr char MQTT_CLIENT_ID[] = "saudi-esp2-relay";
constexpr char TB_HTTP_BASE[] = ""; // Dubai ThingsBoard removed; explicit OTA URL required.
constexpr char TB_DEVICE_TOKEN[] = "";

constexpr uint32_t MQTT_RECONNECT_DELAY_MS = 2000UL;
constexpr uint32_t STATE_REPUBLISH_MS      = 10000UL;
constexpr uint32_t DHT_READ_MS             = 2000UL;

constexpr bool RELAY_ACTIVE_LOW = true;

// ============================================================================
// ------------------------------ RELAY CHANNELS -------------------------------
// ============================================================================
struct RelayChannel {
  const char *item_id;
  uint8_t     pin;
  bool        isOn = false;
};

RelayChannel relays[13] = {
  { "crusher",                22  },
  { "conveyor_1",             27  },
  { "conveyor_2",             23 },
  { "conveyor_3",             19 },
  { "conveyor_4",             13 },
  { "klin",                   21 },
  { "klin_heater",            18 },
  { "heat_blower",            2 },
  { "preheating_tower_fan",   5 },
  { "preheating_tower_heater",4 },
  { "vibration_motor",        14 },
  { "ball_mill_1",            32 },
  { "ball_mill_2",            33 },
};
constexpr uint8_t NUM_RELAYS = 13;

// ============================================================================
// ------------------------------ SENSOR CHANNELS -------------------------------
// ============================================================================
#define KLIN_DHT_PIN 15
#define COOLER_DHT_PIN 25
#define PREHEAT_DHT_PIN 26
#define DHT_TYPE DHT11
DHT klinDht(KLIN_DHT_PIN, DHT_TYPE);
DHT coolerDht(COOLER_DHT_PIN, DHT_TYPE);
DHT preheatDht(PREHEAT_DHT_PIN, DHT_TYPE);

const int sensorPin = 34;
const unsigned long sampleWindow = 50;

const float V_REF = 3.3;
const float ADC_RES = 4095.0;
const float REALISTIC_SENSITIVITY = 0.62;
const float STANDARD_GRAVITY = 9.80665;
const int MOTOR_OFF_BASELINE = 0;

// ============================================================================
// ------------------------------- MQTT CLIENT --------------------------------
// ============================================================================
WiFiClient espClient;
WiFiClient otaHttpClient;
PubSubClient mqtt(espClient);

// -------- HiveMQ Cloud: independent TLS telemetry mirror --------
WiFiClientSecure hiveTls;
PubSubClient hiveMqtt(hiveTls);
uint32_t hiveLastAttemptMs = 0;
uint32_t hiveLastNoticeMs = 0;

void initHiveMqtt() {
  if (!SAUDI_HIVEMQ_ENABLED) return;
  // Verify certificate chain and certificate hostname, never setInsecure().
  hiveTls.setCACert(SAUDI_HIVEMQ_CA_CERT);
  hiveMqtt.setServer(SAUDI_HIVEMQ_HOST, SAUDI_HIVEMQ_PORT);
  hiveMqtt.setSocketTimeout(3);
  hiveMqtt.setKeepAlive(30);
  hiveMqtt.setBufferSize(1024);
}

void maintainHiveMqtt(const char *deviceId) {
  if (!SAUDI_HIVEMQ_ENABLED || WiFi.status()!=WL_CONNECTED) return;
  if (hiveMqtt.connected()) { hiveMqtt.loop(); return; }
  uint32_t now=millis();
  if (now-hiveLastAttemptMs<15000UL) return;
  hiveLastAttemptMs=now;
  if (time(nullptr) < 1700000000) {
    if (now-hiveLastNoticeMs>15000UL) {
      Serial.println("[HIVEMQ] Waiting for NTP time before TLS");
      hiveLastNoticeMs=now;
    }
    return;
  }
  String id = String("saudi-")+deviceId+"-"+WiFi.macAddress();
  id.replace(":", "");
  String statusTopic = String("plant/cement-saudi/") + (String(deviceId).startsWith("esp1") ? "esp1" : "esp2") + "/status";
  bool ok=hiveMqtt.connect(id.c_str(), SAUDI_HIVEMQ_USER, SAUDI_HIVEMQ_PASSWORD,
                           statusTopic.c_str(), 1, true, R"JSON({"value":"offline"})JSON");
  if(ok) hiveMqtt.publish(statusTopic.c_str(), R"JSON({"value":"online"})JSON", true);
  Serial.printf("[HIVEMQ] %s, state=%d\n",ok?"Connected":"Connection failed",hiveMqtt.state());
}

bool cloudPublish(const char* topic, const char *payload, bool retained=false) {
  return hiveMqtt.connected() && hiveMqtt.publish(topic,payload,retained);
}


unsigned long lastReconnectAttemptMs = 0;
unsigned long lastStateRepublishMs   = 0;
unsigned long lastDhtReadMs          = 0;

String valuesTopic()                          { return "plant/cement-saudi/esp2/values"; }
String actuatorCommandTopic()                 { return "plant/cement-saudi/esp2/actuator/command"; }
String actuatorStateTopic()                   { return "plant/cement-saudi/esp2/actuator/state"; }
String overrideCommandTopic()                 { return "plant/cement-saudi/esp2/override/command"; }
String overrideStatusTopic()                  { return "plant/cement-saudi/esp2/override/status"; }

bool klinManualOverride    = false;
bool heaterManualOverride  = false;

void initWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);

  // Use DHCP to obtain network configuration.
  WiFi.begin(SAUDI_WIFI_SSID, SAUDI_WIFI_PASSWORD);

  Serial.printf(
    "[WIFI] Connecting to %s using DHCP\n",
    SAUDI_WIFI_SSID
  );
}


uint32_t lastWifiRetryMs = 0;
bool reconnectWiFiIfNeeded() {
  if (WiFi.status() == WL_CONNECTED) return true;
  uint32_t now=millis();
  if(now-lastWifiRetryMs>=10000UL) {
    lastWifiRetryMs=now;
    WiFi.reconnect();
    Serial.println("[WIFI] Reconnecting...");
  }
  return false;
}

// ============================================================================
// ------------------------------- RELAY CONTROL -------------------------------
// ============================================================================
void writeRelay(RelayChannel &r, bool on) {
  digitalWrite(r.pin, RELAY_ACTIVE_LOW ? (on ? LOW : HIGH) : (on ? HIGH : LOW));
  r.isOn = on;
}

void publishAllActuators() {
  StaticJsonDocument<512> doc;
  doc["type"] = "actuators";
  JsonObject values = doc.createNestedObject("values");
  for (uint8_t i = 0; i < NUM_RELAYS; i++) {
    values[relays[i].item_id] = relays[i].isOn ? "on" : "off";
  }
  char payload[512];
  serializeJson(doc, payload);
  mqtt.publish(actuatorStateTopic().c_str(), payload, true);
  cloudPublish(actuatorStateTopic().c_str(),payload,true);
}

void publishAllOverrides() {
  StaticJsonDocument<256> doc;
  doc["type"] = "overrides";
  JsonObject values = doc.createNestedObject("values");
  values["klin"] = klinManualOverride;
  values["klin_heater"] = heaterManualOverride;
  char payload[256];
  serializeJson(doc, payload);
  mqtt.publish(overrideStatusTopic().c_str(), payload, true);
  cloudPublish(overrideStatusTopic().c_str(),payload,true);
}

void publishRelayState(RelayChannel &r) {
  publishAllActuators();
}

RelayChannel *findRelay(const char *item_id) {
  for (uint8_t i = 0; i < NUM_RELAYS; i++) {
    if (strcmp(relays[i].item_id, item_id) == 0) return &relays[i];
  }
  return nullptr;
}

void publishOverrideStatus(const char *relayId, bool isManual) {
  publishAllOverrides();
  Serial.printf("[OVERRIDE] %s -> manual=%s\n", relayId, isManual ? "true" : "false");
}

// ============================================================================
// -------------------------- OTA & REBOOT MANAGEMENT -------------------------
// ============================================================================
void publishFwVersion() {
  StaticJsonDocument<128> doc;
  doc["title"]   = FIRMWARE_TITLE;
  doc["version"] = FIRMWARE_VERSION;
  char payload[128];
  serializeJson(doc, payload);
  mqtt.publish("plant/cement-saudi/esp2/version", payload, true);
  cloudPublish("plant/cement-saudi/esp2/version",payload,true);

}

#include <Update.h>

void publishOtaStatus(const char *tbState, int progress, const char *msg) {
  StaticJsonDocument<256> doc;
  doc["title"]    = FIRMWARE_TITLE;
  doc["version"]  = FIRMWARE_VERSION;
  doc["status"]   = tbState;
  doc["progress"] = progress;
  doc["message"]  = msg;
  char payload[256];
  serializeJson(doc, payload);
  mqtt.publish("plant/cement-saudi/esp2/ota/status", payload, true);
  cloudPublish("plant/cement-saudi/esp2/ota/status",payload,true);

}

void stopActuatorsSafely() {
  for (uint8_t i = 0; i < NUM_RELAYS; i++) {
    writeRelay(relays[i], false);
  }
  publishAllActuators();
  klinManualOverride = false;
  heaterManualOverride = false;
  Serial.println("[SAFETY] ESP2 safety shutdown confirmed: All 13 relay outputs are OFF.");
}

void performReboot() {
  Serial.println("[SYSTEM] Remote reboot requested! Shutting down relays...");
  stopActuatorsSafely();
  mqtt.publish("plant/cement-saudi/esp2/status", "{\"value\":\"rebooting\"}", true);
  mqtt.loop();
  delay(500);
  ESP.restart();
}

// OTA retains the existing MQTT command and status format but requires
// an explicitly allowed HTTPS host and valid checksum. Default: disabled.
void performRelayOtaStop() { stopActuatorsSafely(); }
void performOTA(const char *url = "", const char *checksum = "", const char *newVersion = "") {
  saudiOtaApply(url,checksum,newVersion,performRelayOtaStop,publishOtaStatus);
}

// ============================================================================
// -------------------------------- MQTT CALLBACK ------------------------------
// ============================================================================
void mqttCallback(char *topic, byte *payload, unsigned int length) {
  String topicStr(topic);
  Serial.printf("[MQTT RX] %s -> %.*s\n", topic, (int)length, (const char *)payload);

  if (topicStr == "plant/cement-saudi/esp2/cmd/reboot" || topicStr == "plant/cement-saudi/cmd/reboot/all") {
    performReboot();
    return;
  }

  if (topicStr == "plant/cement-saudi/esp2/ota/cmd" || topicStr == "plant/cement-saudi/ota/cmd/all") {
    StaticJsonDocument<256> otaDoc;
    DeserializationError err = deserializeJson(otaDoc, payload, length);
    if (!err) {
      const char *url      = otaDoc["url"] | "";
      const char *checksum = otaDoc["checksum"] | "";
      const char *ver      = otaDoc["version"] | "";
      performOTA(url, checksum, ver);
    }
    return;
  }

  if (topicStr.startsWith("v1/devices/me/rpc/request/")) {
    StaticJsonDocument<256> rpcDoc;
    DeserializationError err = deserializeJson(rpcDoc, payload, length);
    if (!err) {
      const char *method = rpcDoc["method"] | "";
      if (strcmp(method, "reboot") == 0) {
        performReboot();
        return;
      }
    }
  }

  if (topicStr == overrideCommandTopic()) {
    StaticJsonDocument<96> doc;
    DeserializationError err = deserializeJson(doc, payload, length);
    if (err) return;
    const char *command = doc["command"] | "";
    const char *actuatorId = doc["actuator"] | "";
    if (strcmp(command, "auto") == 0 && strcmp(actuatorId, "klin") == 0) {
      klinManualOverride = false;
      publishOverrideStatus("klin", false);
    } else if (strcmp(command, "auto") == 0 && strcmp(actuatorId, "klin_heater") == 0) {
      heaterManualOverride = false;
      publishOverrideStatus("klin_heater", false);
    }
    return;
  }

  if (topicStr != actuatorCommandTopic()) return;

  StaticJsonDocument<96> doc;
  DeserializationError err = deserializeJson(doc, payload, length);
  if (err) {
    Serial.printf("[MQTT] Bad JSON: %s\n", err.c_str());
    return;
  }

  const char *actuatorId = doc["actuator"] | "";
  const char *command = doc["command"] | "";
  const char *mode = doc["mode"] | "manual";
  RelayChannel *r = findRelay(actuatorId);
  if (r == nullptr) return;

  if (strcmp(command, "on") == 0) {
    writeRelay(*r, true);
  } else if (strcmp(command, "off") == 0) {
    writeRelay(*r, false);
  } else { Serial.println("[MQTT] Unknown relay command"); return; }

  if (strcmp(mode, "auto") == 0) {
    Serial.printf("[AUTO] %s -> %s\n", r->item_id, r->isOn ? "ON" : "OFF");
  } else if (strcmp(r->item_id, "klin") == 0) {
    klinManualOverride = true;
    publishOverrideStatus("klin", true);
  } else if (strcmp(r->item_id, "klin_heater") == 0) {
    heaterManualOverride = true;
    publishOverrideStatus("klin_heater", true);
  }

  Serial.printf("[RELAY] %s -> %s\n", r->item_id, r->isOn ? "ON" : "OFF");
  publishRelayState(*r);
}

// ============================================================================
// -------------------------------- MQTT CONNECT --------------------------------
// ============================================================================
bool mqttConnect() {
  Serial.printf("[MQTT] Connecting Saudi broker %s:%u...\n", SAUDI_MQTT_HOST, SAUDI_MQTT_PORT);
  String clientId = String(MQTT_CLIENT_ID) + String(random(100000, 999999));
  const char *cid = clientId.c_str();

  const char *willTopic  = "plant/cement-saudi/esp2/status";
  const char *willMsg    = "{\"value\":\"offline\"}";
  uint8_t     willQos    = 1;
  boolean     willRetain = true;

  bool ok = strlen(SAUDI_MQTT_USER) > 0
              ? mqtt.connect(cid, SAUDI_MQTT_USER, SAUDI_MQTT_PASSWORD, willTopic, willQos, willRetain, willMsg)
              : mqtt.connect(cid, willTopic, willQos, willRetain, willMsg);

  if (!ok) {
    Serial.printf("[MQTT] Connect failed, rc=%d\n", mqtt.state());
    return false;
  }

  Serial.println("[MQTT] Connected to Saudi broker!");

  mqtt.publish("plant/cement-saudi/esp2/status", "{\"value\":\"online\"}", true);
  publishOtaStatus("UPDATED", 100, "Firmware is running");
  publishFwVersion();
  Serial.println("[MQTT] Published: plant/cement-saudi/esp2/status = online");

  mqtt.subscribe("plant/cement-saudi/esp2/ota/cmd");
  mqtt.subscribe("plant/cement-saudi/ota/cmd/all");
  mqtt.subscribe("plant/cement-saudi/esp2/cmd/reboot");
  mqtt.subscribe("plant/cement-saudi/cmd/reboot/all");
  bool actuatorSub=mqtt.subscribe(actuatorCommandTopic().c_str());
  bool overrideSub=mqtt.subscribe(overrideCommandTopic().c_str());
  Serial.printf("[MQTT] Subscribe actuator=%s override=%s\n",actuatorSub?"OK":"FAIL",overrideSub?"OK":"FAIL");

  publishAllActuators();
  publishAllOverrides();

  return true;
}

void maintainMqttConnection() {
  if (mqtt.connected()) return;
  // Fail OFF on MQTT loss, including Wi-Fi loss. Do not auto-restore relay ON state.
  bool anyOn=false;
  for(uint8_t i=0;i<NUM_RELAYS;i++) if(relays[i].isOn) anyOn=true;
  if(anyOn){
    for(uint8_t i=0;i<NUM_RELAYS;i++)writeRelay(relays[i],false);
    klinManualOverride=false;heaterManualOverride=false;
    Serial.println("[SAFETY] MQTT offline: relays OFF");
  }
  unsigned long now = millis();
  if (now - lastReconnectAttemptMs < MQTT_RECONNECT_DELAY_MS) return;
  lastReconnectAttemptMs = now;
  mqttConnect();
}

// ============================================================================
// ------------------------------ SENSOR READING --------------------------------
// ============================================================================
void publishAllSensors() {
  float ct = klinDht.readTemperature();
  float ch = klinDht.readHumidity();
  float ot = coolerDht.readTemperature();
  float oh = coolerDht.readHumidity();
  float pt = preheatDht.readTemperature();
  float ph = preheatDht.readHumidity();

  unsigned long startMillis = millis();
  int maxRawPeak = MOTOR_OFF_BASELINE;
  while (millis() - startMillis < sampleWindow) {
    int currentRaw = analogRead(sensorPin);
    if (currentRaw > maxRawPeak) maxRawPeak = currentRaw;
  }
  int trueVibrationRaw = maxRawPeak - MOTOR_OFF_BASELINE;
  if (trueVibrationRaw < 0) trueVibrationRaw = 0;
  float peakVoltage = (trueVibrationRaw * V_REF) / ADC_RES;
  float vibrationMps2 = (peakVoltage / REALISTIC_SENSITIVITY) * STANDARD_GRAVITY;

  StaticJsonDocument<512> doc;
  doc["type"] = "sensors";
  JsonObject values = doc.createNestedObject("values");

  if (!isnan(ct)) values["klin_dht_temp"] = ct;
  if (!isnan(ch)) values["klin_dht_humidity"] = ch;
  if (!isnan(ot)) values["cooler_dht_temp"] = ot;
  if (!isnan(oh)) values["cooler_dht_humidity"] = oh;
  if (!isnan(pt)) values["preheating_tower_dht_temp"] = pt;
  if (!isnan(ph)) values["preheating_tower_dht_humidity"] = ph;
  values["vibration_sensor"] = vibrationMps2;

  char payload[512];
  serializeJson(doc, payload);
  mqtt.publish(valuesTopic().c_str(), payload);
  cloudPublish(valuesTopic().c_str(),payload);

  if (!isnan(ct)) {
    Serial.printf("[SENSOR] klin: %.1fC %.0f%%  cooler: %.1fC %.0f%%  preheat: %.1fC %.0f%%  vib: %.3f m/s^2\n",
                  ct, ch, ot, oh, pt, ph, vibrationMps2);
  }
}

void readAndPublishSensors() {
  publishAllSensors();
}

// ============================================================================
// ---------------------------------- SETUP -----------------------------------
// ============================================================================
void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n=== SAUDI ESP32-2 Relay + Sensor Node ===");

  esp_ota_mark_app_valid_cancel_rollback();

  for (uint8_t i = 0; i < NUM_RELAYS; i++) {
    pinMode(relays[i].pin, OUTPUT);
    writeRelay(relays[i], false);
  }

  klinDht.begin();
  coolerDht.begin();
  preheatDht.begin();
  analogSetAttenuation(ADC_11db);

  initWiFi();
  mqtt.setServer(SAUDI_MQTT_HOST, SAUDI_MQTT_PORT);
  mqtt.setBufferSize(1024);
  mqtt.setCallback(mqttCallback);
  configTime(0,0,"pool.ntp.org","time.google.com");
  initHiveMqtt();

  Serial.printf("[WIFI] local IP=%s\n",WiFi.localIP().toString().c_str());
  Serial.println("=== Setup complete ===\n");
}

// ============================================================================
// ----------------------------------- LOOP -----------------------------------
// ============================================================================
void loop() {
  if (!reconnectWiFiIfNeeded()) {
    // Fail OFF on Wi-Fi loss as well as MQTT loss.
    bool anyOn=false;
    for(uint8_t i=0;i<NUM_RELAYS;i++) if(relays[i].isOn) anyOn=true;
    if(anyOn){
      for(uint8_t i=0;i<NUM_RELAYS;i++) writeRelay(relays[i],false);
      klinManualOverride=false; heaterManualOverride=false;
      Serial.println("[SAFETY] Wi-Fi offline: all relays OFF");
    }
    delay(10);
    return;
  }

  static bool ipPrinted = false;

if (WiFi.status() == WL_CONNECTED && !ipPrinted) {
  Serial.print("[WIFI] DHCP IP: ");
  Serial.println(WiFi.localIP());
  ipPrinted = true;
}

if (WiFi.status() != WL_CONNECTED) {
  ipPrinted = false;
}

  maintainMqttConnection();
  // Avoid potentially blocking TLS connects while equipment is operating.
  bool allOutputsOff=true;
  for(uint8_t i=0;i<NUM_RELAYS;i++) if(relays[i].isOn) allOutputsOff=false;
  if(allOutputsOff) maintainHiveMqtt("esp2-relay");
  else if(hiveMqtt.connected()) hiveMqtt.loop();
  if (mqtt.connected()) {
    mqtt.loop();
  }

  unsigned long now = millis();

  if (mqtt.connected() && now - lastStateRepublishMs >= STATE_REPUBLISH_MS) {
    lastStateRepublishMs = now;
    publishAllActuators();
  }

  if (mqtt.connected() && now - lastDhtReadMs >= DHT_READ_MS) {
    lastDhtReadMs = now;
    readAndPublishSensors();
  }
}