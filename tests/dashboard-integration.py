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
from contextlib import contextmanager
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
    print(script, process.pid, port, ROOT, flush=True)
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
    expect(page.get_by_role("heading", name="Phòng học thông minh")).to_be_visible(timeout=15000)
    return page


def post(page, path, body, csrf=True):
    return page.evaluate("""async ([path, body, csrf]) => {
      const session = await (await fetch('/api/auth/session')).json()
      const headers = { 'Content-Type': 'application/json' }
      if (csrf) headers['X-CSRF-Token'] = session.csrfToken
      const response = await fetch('/api/classroom/' + path, {method:'POST',headers,body:JSON.stringify(body)})
      return { status: response.status, result: await response.json() }
    }""", [path, body, csrf])


def card(page, name):
    return page.locator("article.card").filter(has=page.get_by_role("heading", name=name, exact=True))


def exercise(browser, client, password):
    commands = Queue()
    client.on_message = lambda _, __, msg: commands.put(json.loads(msg.payload))
    client.subscribe(COMMAND, qos=1)
    seq = 0

    def send(topic, **fields):
        nonlocal seq
        seq += 1
        data = {"deviceId": "integration", "seq": seq, **fields}
        client.publish(topic, json.dumps(data), qos=1).wait_for_publish(5)

    def security(armed, motion=False, buzzer=False, **extra):
        send(EVENT, armed=armed, motion=motion, buzzer=buzzer, ready=True, **extra)

    viewer = login(browser, "viewer", secrets.token_urlsafe(20), register=True)
    operator = login(browser, "operator", password)
    operator.goto(URL + "/dashboard/giam-sat")
    arm = operator.get_by_role("button", name="Bật giám sát", exact=True)
    expect(arm).to_be_disabled()
    assert post(viewer, "action", {"action": "arm", "armed": True})["status"] == 403
    assert post(operator, "action", {"action": "arm", "armed": True}, csrf=False)["status"] == 403
    assert post(viewer, "chat", {"question": "PIR?"}, csrf=False)["status"] == 403
    assert "ngoại tuyến" in post(viewer, "chat", {"question": "Khoảng cách?"})["result"]["answer"]
    assert commands.empty()

    headers = {"Content-Type": "text/plain", "X-Light-Source": "usb"}
    endpoint = URL + "/sensing/light"
    assert viewer.request.post(endpoint, data="4096", headers=headers).status == 400
    assert viewer.request.post(endpoint, data="512", headers=headers).status == 204
    expect(card(viewer, "Ánh sáng")).to_contain_text("USB")
    expect(card(operator, "Ánh sáng")).to_contain_text("ADC 512")
    expect(card(viewer, "Ánh sáng")).to_contain_text(re.compile(r"12\s*%"))
    expect(arm).to_be_disabled()
    distance = card(operator, "Khoảng cách vật cản")
    overview = card(viewer, "Khoảng cách")
    send(SENSING, distanceCm=34.5, lightAdc=125, lightPercent=97)
    for widget in [distance, overview]:
        expect(widget).to_contain_text(re.compile(r"34,5\s*cm.*Cập nhật lúc \d+:\d+:\d+", re.S))
    assert viewer.request.post(endpoint, data="850", headers=headers).status == 204
    expect(card(viewer, "Ánh sáng")).to_contain_text("ADC 125")
    expect(card(viewer, "Ánh sáng")).to_contain_text("MQTT")
    send(SENSING, distanceCm=None, lightAdc=0, lightPercent=100)
    for widget in [distance, overview]:
        expect(widget).to_contain_text(re.compile(r"Không đọc được số đo.*Thử lúc \d+:\d+:\d+"))
    expect(card(viewer, "Ánh sáng")).to_contain_text("ADC 0")
    send(SENSING, distanceCm=21, lightAdc=4100)
    expect(distance).to_contain_text("21 cm")
    expect(card(viewer, "Ánh sáng")).to_contain_text("Không đọc được")
    print("NC7 live updates on both pages, timestamps and independent failures OK", flush=True)

    security(False, snapshot=True)
    expect(arm).to_be_enabled()
    arm.click()
    cmd = commands.get(timeout=5)
    assert cmd["armed"] and cmd["device"] == "security"
    security(True, commandId="unrelated", applied=True)
    security(False, snapshot=True)
    expect(arm).to_be_disabled()
    security(True, commandId=cmd["commandId"], applied=True)
    panel = card(operator, "Chế độ giám sát")
    expect(panel).to_contain_text("ESP32 đã xác nhận")
    security(True, True, True)
    expect(panel).to_contain_text("Đang kêu")
    expect(card(operator, "Nhật ký giám sát")).to_contain_text("PIR phát hiện chuyển động")
    operator.get_by_role("button", name="Tắt còi", exact=True).click()
    cmd = commands.get(timeout=5)
    assert cmd["clear"]
    security(True, True, False, commandId=cmd["commandId"], applied=True)
    expect(panel).to_contain_text("Có chuyển động")
    expect(panel).not_to_contain_text("Đang kêu")
    send("classroom/device/availability", status="offline")
    expect(panel).to_contain_text("Mất kết nối")
    expect(overview).to_contain_text("Số đo gần nhất lúc")
    send(SENSING, distanceCm=28.5, lightAdc=0, lightPercent=100)
    expect(panel).to_contain_text("Đang đồng bộ")
    disarm = operator.get_by_role("button", name="Tắt giám sát", exact=True)
    expect(disarm).to_be_disabled()
    security(True, snapshot=True, bootId="abcdef0123456789", motionCount=2, missedMotionCount=2)
    expect(card(operator, "Nhật ký giám sát")).to_contain_text("2 lần chuyển động")
    disarm.click()
    cmd = commands.get(timeout=5)
    assert cmd["armed"] is False
    security(False, commandId=cmd["commandId"], applied=True)
    expect(arm).to_be_enabled()
    viewer.goto(URL + "/dashboard/giam-sat")
    expect(viewer.get_by_role("button", name="Bật giám sát", exact=True)).to_be_disabled()
    expect(card(viewer, "Chế độ giám sát")).to_contain_text("chỉ có quyền xem")
    print("NC8 viewer/operator, CSRF, command correlation, silence and reconnect OK", flush=True)

    viewer.goto(URL + "/dashboard/chatbot")
    viewer.get_by_role("button", name="Khoảng cách", exact=True).click()
    reply = viewer.locator("article.notice")
    expect(reply).to_contain_text("28,5 cm")
    expect(reply).to_contain_text("Gemini chưa được cấu hình")
    viewer.get_by_role("button", name="PIR và còi", exact=True).click()
    expect(reply).to_contain_text("Giám sát tắt")
    assert "một đại lượng" in post(viewer, "chat", {"question": "Lịch sử nhiệt độ và độ ẩm?"})["result"]["answer"]
    viewer.get_by_role("button", name="Lịch sử nhiệt độ", exact=True).click()
    expect(reply).to_contain_text("Chưa truy vấn được lịch sử trên MongoDB")
    assert post(viewer, "chat", {"question": "Lịch sử ánh sáng?"})["status"] == 429
    print("NC9 viewer chat, missing data, fallback, archive unavailable and cooldown OK", flush=True)


def main():
    with tempfile.TemporaryDirectory(prefix="classroom-check-") as directory:
        password = secrets.token_urlsafe(20)
        env = dict(os.environ, PORT=str(WEB_PORT), MQTT_PORT=str(MQTT_PORT), CLASSROOM_HOST=HOST,
                   LIGHT_BRIGHT_ADC="4095", LIGHT_DARK_ADC="0", MQTT_RUNTIME=directory, CLASSROOM_RUNTIME=directory, CB1_MQTT_LAN_IP="", NC5_LOCAL_ACCOUNTS="1",
                   NC5_OPERATOR_USER="operator", NC5_OPERATOR_PASSWORD=password, NC1_MONGODB_URI="",
                   NC5_MONGODB_URI="", GEMINI_API_KEY="", NC3_GMAIL_USER="", NC3_GMAIL_APP_PASSWORD="",
                   NODE_RED_ADMIN_PASSWORD="", NTFY_TOKEN="")
        with service("mqtt/cb1-broker.mjs", MQTT_PORT, env), service("dashboard/start.cjs", WEB_PORT, env):
            client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
            client.connect(HOST, MQTT_PORT)
            client.loop_start()
            try:
                with sync_playwright() as playwright:
                    chrome = shutil.which("google-chrome-stable") or shutil.which("chromium")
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
