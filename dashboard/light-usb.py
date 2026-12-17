# /// script
# dependencies = ["pyserial==3.5", "pyusb==1.3.1"]
# ///
"""Forward the ESP32's newline-delimited ADC readings to local Node-RED."""
import http.client
import os
import re
import struct
import sys
import time

import serial
from serial.tools import list_ports
import usb.core
import usb.util

VID, PID = 0x10C4, 0xEA60


def chunks():
    port = os.getenv("LIGHT_PORT")
    if not port:
        ports = [p.device for p in list_ports.comports() if (p.vid, p.pid) == (VID, PID)]
        if len(ports) > 1:
            raise RuntimeError("Set LIGHT_PORT to select one CP2102")
        port = ports[0] if ports else None
    if port:
        with serial.Serial(port, 115200, timeout=1, exclusive=True) as uart:
            uart.reset_input_buffer()
            while True:
                yield uart.read_until(size=128)
    else:
        # Linux without the cp210x kernel module. Never detach an active driver.
        devices = list(usb.core.find(find_all=True, idVendor=VID, idProduct=PID))
        if len(devices) != 1 or devices[0].is_kernel_driver_active(0):
            raise RuntimeError("Waiting for one available CP2102")
        device = devices[0]
        usb.util.claim_interface(device, 0)
        try:
            device.ctrl_transfer(0x41, 0, 1, 0)
            device.ctrl_transfer(0x41, 0x1E, 0, 0, struct.pack("<I", 115200))
            device.ctrl_transfer(0x41, 3, 0x800, 0)
            device.ctrl_transfer(0x41, 7, 0x300, 0)
            device.ctrl_transfer(0x41, 0x12, 0x0A, 0)  # Purge stale RX bytes.
            # Drain queued USB packets until the first quiet interval.
            while True:
                try:
                    device.read(0x81, 4096, timeout=30)
                except usb.core.USBTimeoutError:
                    break
            while True:
                try:
                    yield bytes(device.read(0x81, 64, timeout=1000))
                except usb.core.USBTimeoutError:
                    yield b""
        finally:
            usb.util.dispose_resources(device)


def forward():
    connection = http.client.HTTPConnection("127.0.0.1", int(os.getenv("PORT", "1888")), timeout=2)
    stream = chunks()
    try:
        pending = b""
        ready = False
        for chunk in stream:
            lines = (pending + chunk).split(b"\n")
            pending = lines.pop()
            if len(pending) > 128:
                pending = b"x"
            for line in lines:
                if ready and re.fullmatch(rb"[0-9]{1,4}\r?", line) and int(line) <= 4095:
                    raw = int(line)
                    connection.request("POST", "/sensing/light", str(raw), {"Content-Type": "text/plain", "X-Light-Source": "usb"})
                    response = connection.getresponse()
                    response.read()
                    if response.status != 204:
                        raise RuntimeError(f"Node-RED HTTP {response.status}")
                    print(f"GPIO34 ADC {raw}", flush=True)
                ready = True
    finally:
        stream.close()
        connection.close()


def main():
    while True:
        try:
            forward()
        except (RuntimeError, OSError, http.client.HTTPException, usb.core.USBError) as error:
            print(error, file=sys.stderr)
            time.sleep(2)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
