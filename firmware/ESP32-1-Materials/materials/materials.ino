
#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <HX711.h>
#include <ESP32Servo.h>
#include <math.h>
#include "saudi_secrets.h"
#include "saudi_hivemq_config.h"
#include "saudi_ota_common.h"

constexpr uint8_t SHARED_SCK_PIN=32;
constexpr int SERVO_HOME_ANGLE=30, SERVO_OPEN_ANGLE=120;
constexpr float CALIBRATION_FACTORS[4] = {
    455.000f,  // Gypsum
    434.217f,  // Clay
    424.300f,  // Iron Ore
    653.492f   // Sand
};
constexpr float ZERO_BAND_G=0.5f;
constexpr uint32_t TELEMETRY_INTERVAL_MS=500;
constexpr uint32_t WIFI_RETRY_MS=10000, MQTT_RETRY_MS=2500;
constexpr uint32_t HX_SAMPLE_TIMEOUT_MS=1200; // close on missing HX711 data
constexpr uint32_t MAX_GATE_OPEN_MS=30000; // hard stop if weight never reaches target
const char *CMD_TOPIC="plant/cement-saudi/esp1/command";
const char *VALUES_TOPIC="plant/cement-saudi/esp1/values";
const char *STATUS_TOPIC="plant/cement-saudi/esp1/status";
const char *ACT_CMD_TOPIC="plant/cement-saudi/esp1/actuator/command";
const char *ACT_STATE_TOPIC="plant/cement-saudi/esp1/actuator/state";

struct MaterialFeed {
  const char *id;
  uint8_t dout, servoPin;
  HX711 loadCell; // individual object as in Dubai; shared SCK is clocked collectively below
  Servo servo;
  bool tared=false, dispensing=false;
  int32_t raw=0, tare=0;
  float lastWeight=0, targetGrams=0;
  uint32_t lastValidMs=0, dispenseStartMs=0;
};
MaterialFeed materials[4]={
  {"gypsum",22,27}, {"clay",23,26},
  {"iron_ore",5,14}, {"sand",15,13}
};
constexpr uint8_t N=4;
Servo limestone;
bool limestoneOpen=false;
WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);
uint32_t lastPublishMs=0,lastWiFiMs=0,lastMqttMs=0;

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


// A frame is valid ONLY when all four HX711 DOUT lines are LOW at once.
// Each clock pulse then advances ALL four ADCs simultaneously.
// This routine does not use individual HX711::read()/get_units() calls.
bool readAllRaw(int32_t out[N], uint32_t waitMs=150) {
  uint32_t start=millis();
  while(true){
    bool ready=true;
    for(uint8_t i=0;i<N;i++) if(digitalRead(materials[i].dout)==HIGH) ready=false;
    if(ready)break;
    if(millis()-start>=waitMs)return false;
    delay(1);
  }
  uint32_t data[N]={0,0,0,0};
  noInterrupts();
  for(uint8_t bit=0;bit<24;bit++){
    digitalWrite(SHARED_SCK_PIN,HIGH);
    delayMicroseconds(2);
    for(uint8_t i=0;i<N;i++)data[i]=(data[i]<<1)|(digitalRead(materials[i].dout)?1U:0U);
    digitalWrite(SHARED_SCK_PIN,LOW);
    delayMicroseconds(2);
  }
  // 25th pulse: next conversion, HX711 channel A with gain 128.
  digitalWrite(SHARED_SCK_PIN,HIGH);
  delayMicroseconds(2);
  digitalWrite(SHARED_SCK_PIN,LOW);
  interrupts();
  for(uint8_t i=0;i<N;i++){
    if(data[i]&0x800000U)data[i]|=0xFF000000U;
    out[i]=(int32_t)data[i];
  }
  return true;
}

void closeMaterial(MaterialFeed &m,const char *reason);
void stopAll(const char *reason);
void publishValues();

// Reading the whole synchronized frame updates all four material objects.
bool sampleAll(uint32_t waitMs=150){
  int32_t frame[N];
  if(!readAllRaw(frame,waitMs))return false;
  uint32_t now=millis();
  for(uint8_t i=0;i<N;i++){
    MaterialFeed &m=materials[i];
    m.raw=frame[i];m.lastValidMs=now;
    if(m.tared){
      float w = (float)(m.raw - m.tare) / CALIBRATION_FACTORS[i];
      m.lastWeight=(w<ZERO_BAND_G)?0.0f:w;
    }
  }
  return true;
}

void publishMaterialStatus(MaterialFeed &m,const char *state){
  StaticJsonDocument<192> doc;
  doc["type"]="material";doc["material"]=m.id;
  doc["target"]=m.targetGrams;doc["status"]=state;
  char buf[192];serializeJson(doc,buf,sizeof(buf));
  if(mqtt.connected())mqtt.publish(STATUS_TOPIC,buf);
  cloudPublish(STATUS_TOPIC,buf);
}
void publishValues(){
  StaticJsonDocument<256> doc;
  doc["type"]="materials";doc["unit"]="g";
  JsonObject vals=doc.createNestedObject("values");
  for(auto &m:materials){
    if(m.tared && millis()-m.lastValidMs<=HX_SAMPLE_TIMEOUT_MS) vals[m.id]=m.lastWeight;
    else vals[m.id]=nullptr;
  }
  char buf[256];serializeJson(doc,buf,sizeof(buf));
  if(mqtt.connected())mqtt.publish(VALUES_TOPIC,buf);
  cloudPublish(VALUES_TOPIC,buf);
}
void publishLimestone(){
  StaticJsonDocument<128> doc;
  doc["type"]="actuators";
  doc.createNestedObject("values")["lime_stone"]=limestoneOpen?"open":"close";
  char buf[128];serializeJson(doc,buf,sizeof(buf));
  if(mqtt.connected())mqtt.publish(ACT_STATE_TOPIC,buf,true);
  cloudPublish(ACT_STATE_TOPIC,buf,true);
}
void setLimestone(bool open){
  limestoneOpen=open;limestone.write(open?SERVO_OPEN_ANGLE:SERVO_HOME_ANGLE);
  Serial.printf("[LIMESTONE] %s\n",open?"OPEN":"CLOSE");publishLimestone();
}
void closeMaterial(MaterialFeed &m,const char *reason){
  m.servo.write(SERVO_HOME_ANGLE);m.dispensing=false;
  Serial.printf("[DISPENSE STOP] %s measured=%.2fg target=%.2fg %s\n",
    m.id,m.lastWeight,m.targetGrams,reason);
  publishMaterialStatus(m,reason);
}
void stopAll(const char *reason){
  for(auto &m:materials){
    if(m.dispensing)closeMaterial(m,reason);
    else m.servo.write(SERVO_HOME_ANGLE);
  }
  setLimestone(false);
}
MaterialFeed *materialById(const char *name){
  for(auto &m:materials)if(strcmp(m.id,name)==0)return &m;
  return nullptr;
}
bool anyDispensing(){for(auto &m:materials)if(m.dispensing)return true;return false;}

// Dubai logic: current tray reading + additional requested weight.
void startDispense(MaterialFeed &m,float requested){
  if(!isfinite(requested)||requested<=0.0f){Serial.println("[BLOCK] bad target");return;}
  if(anyDispensing()){Serial.println("[BLOCK] another gate is dispensing");return;}
  if(!m.tared || millis()-m.lastValidMs>HX_SAMPLE_TIMEOUT_MS){
    Serial.printf("[BLOCK] %s scale not initialized\n",m.id);return;
  }
  // Read a fresh SHARED frame, not one object's get_units().
  if(!sampleAll(180)){Serial.println("[BLOCK] HX711 shared read unavailable");return;}
  float existing=m.lastWeight;
  m.targetGrams=existing+requested;
  m.dispensing=true;
  m.dispenseStartMs=millis();
  m.servo.write(SERVO_OPEN_ANGLE);
  Serial.printf("[DISPENSE START] %s %.2fg + %.2fg -> %.2fg (open %d)\n",
    m.id,existing,requested,m.targetGrams,SERVO_OPEN_ANGLE);
  publishMaterialStatus(m,"dispensing");
}
void serviceDispensing(){
  if(!anyDispensing())return;
  // main loop samples frequently, only check fresh data here
  for(auto &m:materials){
    if(!m.dispensing)continue;
    if(millis()-m.lastValidMs>HX_SAMPLE_TIMEOUT_MS){closeMaterial(m,"sensor_unavailable");continue;}
    if(millis()-m.dispenseStartMs>MAX_GATE_OPEN_MS){closeMaterial(m,"timeout");continue;}
    if(m.lastWeight>=m.targetGrams)closeMaterial(m,"done");
  }
}

// User must confirm that all trays are physically EMPTY during startup.
bool tareAllEmpty(){
  int64_t sum[N]={0,0,0,0};
  constexpr int NUM_TARE_FRAMES=12;
  int count=0;
  for(int attempt=0;attempt<35 && count<NUM_TARE_FRAMES;attempt++){
    int32_t frame[N];
    if(!readAllRaw(frame,220))continue;
    for(uint8_t i=0;i<N;i++)sum[i]+=frame[i];
    count++;
  }
  if(count<NUM_TARE_FRAMES){
    Serial.printf("[TARE] failed shared SCK, %d/%d frames\n",count,NUM_TARE_FRAMES);
    for(auto &m:materials)m.tared=false;
    return false;
  }
  for(uint8_t i=0;i<N;i++){
    auto &m=materials[i];m.tare=(int32_t)(sum[i]/count);
    m.tared=true;m.lastWeight=0;m.lastValidMs=millis();
    Serial.printf("[TARE] %s raw zero=%ld\n",m.id,(long)m.tare);
  }
  return true;
}
// Reset a single tray only after its physical emptiness is confirmed.
void tareOneEmpty(MaterialFeed &m){
  if(anyDispensing()){Serial.println("[BLOCK] close all gates first");return;}
  int64_t sum=0;int count=0;
  for(int attempt=0;attempt<25 && count<10;attempt++){
    if(!sampleAll(220))continue;
    sum+=m.raw;count++;
  }
  if(count<10){Serial.println("[TARE] shared frame unavailable");return;}
  m.tare=(int32_t)(sum/count);m.lastWeight=0;m.tared=true;
  Serial.printf("[TARE] %s reset to zero (tray confirmed empty)\n",m.id);
  publishValues();
}

// OTA is separate from the HiveMQ telemetry client: the local Saudi broker
// remains the only accepted command source.
constexpr char SAUDI_FW_TITLE[] = "esp1_materials_saudi";
constexpr char SAUDI_FW_VERSION[] = "2.1.0-saudi-ota-candidate";
void publishMaterialsOtaStatus(const char *state, int progress, const char *msg) {
  StaticJsonDocument<256> d;
  d["title"]=SAUDI_FW_TITLE;d["version"]=SAUDI_FW_VERSION;
  d["status"]=state;d["progress"]=progress;d["message"]=msg;
  char buf[256];serializeJson(d,buf,sizeof(buf));
  if (mqtt.connected()) mqtt.publish("plant/cement-saudi/esp1/ota/status",buf,true);
  cloudPublish("plant/cement-saudi/esp1/ota/status",buf,true);
}
void publishMaterialsFirmwareVersion() {
  StaticJsonDocument<128> d;
  d["title"]=SAUDI_FW_TITLE;d["version"]=SAUDI_FW_VERSION;
  char buf[128];serializeJson(d,buf,sizeof(buf));
  if (mqtt.connected()) mqtt.publish("plant/cement-saudi/esp1/version",buf,true);
  cloudPublish("plant/cement-saudi/esp1/version",buf,true);
}
void stopMaterialsForOta() { stopAll("ota_stop"); }
void performMaterialsOta(const char *url,const char *md5,const char *version) {
  saudiOtaApply(url,md5,version,stopMaterialsForOta,publishMaterialsOtaStatus);
}

void mqttCallback(char *topic,byte *payload,unsigned int len){
  StaticJsonDocument<256> doc;
  if(deserializeJson(doc,payload,len)){Serial.println("[MQTT] invalid JSON");return;}
  if(strcmp(topic,"plant/cement-saudi/esp1/ota/cmd")==0) {
    const char *url=doc["url"]|"";
    const char *md5=doc["checksum"]|"";
    const char *version=doc["version"]|"";
    performMaterialsOta(url,md5,version);
    return;
  }
  if(strcmp(topic,ACT_CMD_TOPIC)==0){
    const char *name=doc["actuator"]|"";const char *cmd=doc["command"]|"";
    if(strcmp(name,"lime_stone"))return;
    if(strcmp(cmd,"open")==0)setLimestone(true);
    else if(strcmp(cmd,"close")==0)setLimestone(false);
    return;
  }
  if(strcmp(topic,CMD_TOPIC))return;
  const char *action=doc["action"]|"target";
  if(strcmp(action,"stop")==0){stopAll("stopped");return;}
  MaterialFeed *m=materialById(doc["material"]|"");
  if(!m){Serial.println("[MQTT] unknown material");return;}
  if(strcmp(action,"empty_tray")==0 || strcmp(action,"tare")==0){
    if(doc["empty_confirmed"]==true)tareOneEmpty(*m);
    else Serial.println("[BLOCK] empty_confirmed:true required");
    return;
  }
  if(strcmp(action,"target")==0)startDispense(*m,doc["target"]|0.0f);
}
void maintainConnections(){
  if(WiFi.status()!=WL_CONNECTED){
    if(millis()-lastWiFiMs>=WIFI_RETRY_MS){
      lastWiFiMs=millis();WiFi.begin(SAUDI_WIFI_SSID,SAUDI_WIFI_PASSWORD);
      Serial.println("[WIFI] reconnecting");
    }
    return;
  }
  if(mqtt.connected())return;
  if(millis()-lastMqttMs<MQTT_RETRY_MS)return;
  lastMqttMs=millis();
  String cid="saudi-dubai-shared-"+WiFi.macAddress();cid.replace(":","");
  if(mqtt.connect(cid.c_str(),SAUDI_MQTT_USER,SAUDI_MQTT_PASSWORD,
      "plant/cement-saudi/esp1/connection",1,true,"offline")){
    mqtt.subscribe(CMD_TOPIC);mqtt.subscribe(ACT_CMD_TOPIC);
    mqtt.subscribe("plant/cement-saudi/esp1/ota/cmd");
    publishMaterialsFirmwareVersion();
    publishMaterialsOtaStatus("UPDATED",100,"Firmware running");
    mqtt.publish("plant/cement-saudi/esp1/connection","online",true);
    mqtt.publish(STATUS_TOPIC,"{\"value\":\"online\"}",true);
    publishLimestone();publishValues();
    Serial.println("[MQTT] Saudi dashboard connected; DIRECT target ready");
  }else Serial.printf("[MQTT] connection failed rc=%d\n",mqtt.state());
}
void setup(){
  Serial.begin(115200);delay(600);
  Serial.println("[BOOT] Saudi Dubai style: COMMON SCK GPIO32, cumulative targets");
  ESP32PWM::allocateTimer(0);ESP32PWM::allocateTimer(1);
  for(auto &m:materials){
    m.servo.setPeriodHertz(50);m.servo.attach(m.servoPin,500,2400);
    m.servo.write(SERVO_HOME_ANGLE);
  }
  limestone.setPeriodHertz(50);limestone.attach(25,500,2400);
  limestone.write(SERVO_HOME_ANGLE);
  pinMode(SHARED_SCK_PIN,OUTPUT);digitalWrite(SHARED_SCK_PIN,LOW);
  for(uint8_t i=0;i<N;i++){
    MaterialFeed &m=materials[i];
    pinMode(m.dout,INPUT);
    m.loadCell.begin(m.dout,SHARED_SCK_PIN);
    m.loadCell.set_scale(CALIBRATION_FACTORS[i]);
  }
  delay(400);
  tareAllEmpty(); // four EMPTY, installed, stationary trays required at boot
  WiFi.mode(WIFI_STA);WiFi.begin(SAUDI_WIFI_SSID,SAUDI_WIFI_PASSWORD);
  mqtt.setServer(SAUDI_MQTT_HOST,SAUDI_MQTT_PORT);
  mqtt.setCallback(mqttCallback);mqtt.setBufferSize(512);
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  initHiveMqtt();
}
void loop(){
  maintainConnections();
  if(mqtt.connected())mqtt.loop();
  // TLS connect may block briefly; never initiate it while a gate is open.
  if(!anyDispensing()) maintainHiveMqtt("esp1-materials");
  else if(hiveMqtt.connected()) hiveMqtt.loop();
  // Network loss closes gates; 30-second max-open watchdog is also enforced.
  if(anyDispensing() && (WiFi.status()!=WL_CONNECTED || !mqtt.connected())){
    stopAll("network_lost");
  }
  if(sampleAll(90)){
    serviceDispensing();
  }else if(anyDispensing()){
    serviceDispensing(); // closes after sensor data-loss timeout
  }
  if(millis()-lastPublishMs>=TELEMETRY_INTERVAL_MS){
    lastPublishMs=millis();publishValues();
  }
}
