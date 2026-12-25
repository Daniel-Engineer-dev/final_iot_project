# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright>=1.50,<2", "paho-mqtt>=2,<3"]
# ///
"""Run the real local broker, Node-RED and two browser sessions without external services."""

import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
from contextlib import contextmanager, nullcontext
from pathlib import Path
from queue import Queue

import paho.mqtt.client as mqtt
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1"
MQTT_PORT, WEB_PORT = 11883, 11888
URL = f"http://{HOST}:{WEB_PORT}"
COMMAND = "classroom/security/cmd"
EVENT = "classroom/security/event"
SENSING = "classroom/sensing/telemetry"


@contextmanager
def service(script, port, env):
    with socket.socket() as check:
        check.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        check.bind((HOST, port))
    process = subprocess.Popen(["node", script], cwd=ROOT, env=env, stdout=subprocess.DEVNULL)
    print(script, process.pid, port, flush=True)
    try:
        for _ in range(200):
            if process.poll() is not None:
                raise RuntimeError(f"{script} exited with {process.returncode}")
            try:
                with socket.create_connection((HOST, port), timeout=0.2):
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise TimeoutError(script)
        yield
    finally:
        if process.poll() is None:
            if os.name == "nt":
                subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True)
            else:
                process.terminate()
            try:
                process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def login(browser, user, password, register=False):
    page = browser.new_page(viewport={"width": 390 if register else 1280, "height": 860})
    page.goto(URL + "/dang-nhap")
    if register:
        page.locator("#switch").click()
        page.locator('[name=confirmation]').fill(password)
    page.locator('[name=username]').fill(user)
    page.locator('[name=password]').fill(password)
    page.locator("#submit").click()
    page.wait_for_url(URL + "/dashboard/tong-quan")
    expect(page.get_by_text("Đăng xuất", exact=True)).to_be_visible(timeout=15000)
    return page


def post(page, path, body, csrf=True):
    return page.evaluate("""async ([path, body, csrf]) => {
      const session = await (await fetch('/api/auth/session')).json()
      const headers = { 'Content-Type': 'application/json' }
      if (csrf) headers['X-CSRF-Token'] = session.csrfToken
      const response = await fetch('/api/classroom/' + path, {method:'POST',headers,body:JSON.stringify(body)})
      return { status: response.status, result: await response.json() }
    }""", [path, body, csrf])


def exercise(browser, client, password):
    commands = Queue()
    client.on_message = lambda c, u, msg: commands.put(json.loads(msg.payload))
    client.subscribe([("classroom/control/cmd", 1), (COMMAND, 1)])
    first = login(browser, "student1", password, True)
    second = login(browser, "student2", password, True)
    first.on("pageerror", lambda e: print(e))
    def send(topic, **values):
        data = dict(deviceId="esp32-test", **values)
        client.publish(topic, json.dumps(data), qos=1).wait_for_publish()
    send(SENSING, seq=1, distanceCm=34.5, lightAdc=125, lightPercent=97)
    for page in [first, second]:
        expect(page.locator("body")).to_contain_text("34.5 cm", timeout=10000)
    assert post(first, "chat", {"question":"PIR?"}, False)["status"] == 403
    assert "34,5 cm" in post(first, "chat", {"question":"Khoảng cách?"})["result"]["answer"]
    first.goto(URL+"/dashboard/dieu-khien")
    first.get_by_text("Mở cửa", exact=True).click(timeout=4000)
    cmd = commands.get(timeout=5)
    assert cmd["open"] and cmd["angle"] == 50
    send("classroom/control/state", **cmd, applied=True)
    expect(second.locator("body")).to_contain_text("Lệnh mở")
    first.get_by_text("Áp dụng LED", exact=True).click()
    led = commands.get(timeout=5)
    assert led["device"] == "led" and led["brightness"] == 60
    send("classroom/control/state", **led, applied=True)
    send(EVENT, armed=False, motion=False, buzzer=False, ready=True, snapshot=True)
    expect(second.locator("body")).to_contain_text("Yên tĩnh")
    first.get_by_text("Bật giám sát", exact=True).click()
    arm = commands.get(timeout=5)
    assert arm["armed"]
    send(EVENT, commandId=arm["commandId"], applied=True, armed=True, motion=True, buzzer=True)
    expect(second.locator("body")).to_contain_text("Còi bật")
    first.goto(URL+"/dashboard/lich-su")
    first.get_by_text("Tra cứu", exact=True).click()
    expect(first.locator("body")).to_contain_text("MongoDB")
    first.goto(URL+"/dashboard/chatbot")
    first.get_by_label("Câu hỏi").fill("PIR?")
    first.get_by_text("Gửi", exact=True).click()
    expect(first.locator("body")).to_contain_text("Giám sát bật")
    second.get_by_text("Đăng xuất", exact=True).click()
    second.wait_for_url(URL+"/dang-nhap")
    assert second.request.get(URL+"/api/nc2/history").status == 401
    assert first.request.get(URL+"/api/auth/session").json()["user"]["username"] == "student1"
    again = login(browser, "student2", password)
    expect(again.locator("body")).to_contain_text("Lệnh mở")
    print("Two clients, MQTT, ACK, session and logout OK")

def main():
    with tempfile.TemporaryDirectory(prefix="classroom-check-") as directory:
        password = secrets.token_urlsafe(20)
        env = dict(os.environ, PORT=str(WEB_PORT), MQTT_PORT=str(MQTT_PORT), CLASSROOM_HOST=HOST,
                   MQTT_RUNTIME=directory, CLASSROOM_RUNTIME=directory, CB1_MQTT_LAN_IP="", NC5_LOCAL_ACCOUNTS="1",
                   NC1_MONGODB_URI="",
                   NC5_MONGODB_URI="", GEMINI_API_KEY="", NC3_GMAIL_USER="", NC3_GMAIL_APP_PASSWORD="",
                   NODE_RED_ADMIN_PASSWORD="", NTFY_TOKEN="")
        broker = nullcontext() if os.getenv("TEST_EXTERNAL_BROKER") else service("mqtt/cb1-broker.mjs", MQTT_PORT, env)
        with broker, service("dashboard/start.cjs", WEB_PORT, env):
            client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
            client.connect(HOST, MQTT_PORT)
            client.loop_start()
            try:
                with sync_playwright() as playwright:
                    chrome = shutil.which("google-chrome-stable") or shutil.which("chromium") or os.getenv("CHROME_BIN")
                    browser = playwright.chromium.launch(executable_path=chrome)
                    try:
                        exercise(browser, client, password)
                    finally:
                        browser.close()
            finally:
                client.disconnect()
                client.loop_stop()


if __name__ == "__main__":
    main()
