# Завантажити гами University of Iowa MIS (theremin.music.uiowa.edu/MIS.html — «may be downloaded and used for any
# projects, without restrictions»): кожен інструмент — своя тека з файлами aif, як на сайті.
#
#   python3 fetch.py <тека для записів> MISflute MISoboe MISBbclarinet MISbassoon MISBbtrumpet MISFrenchhorn \
#       MIStenortrombone MISviolin2012 MISviola2012 MIScello2012 MISdoublebass2012
#
# Назва — сторінка інструмента на сайті (MISflute.html); сторінку беремо з сайту (або з <тека>/pages/, якщо вона там
# уже лежить), з неї — посилання на файли aif. Уже завантажені файли не качаються вдруге.
import concurrent.futures as cf
import os
import re
import subprocess
import sys
import urllib.parse

root = os.path.abspath(sys.argv[1])
base = "https://theremin.music.uiowa.edu/"
pages = os.path.join(root, "pages")
os.makedirs(pages, exist_ok=True)
jobs = []
for page in sys.argv[2:]:
    html_path = os.path.join(pages, page + ".html")
    if not os.path.exists(html_path):
        subprocess.run(["curl", "-sfL", "--retry", "3", "-o", html_path, base + page + ".html"], check=True)
    html = open(html_path, encoding="latin-1").read()
    out = os.path.join(root, page)
    os.makedirs(out, exist_ok=True)
    for href in re.findall(r'href="([^"]+\.aiff?)"', html, flags=re.I):
        name = href.split("/")[-1].replace("\t", "").replace(" ", "")
        jobs.append((base + urllib.parse.quote(href), os.path.join(out, name)))


def get(job):
    url, dst = job
    if os.path.exists(dst) and os.path.getsize(dst) > 10000:
        return 0
    r = subprocess.run(["curl", "-sfL", "--retry", "3", "--max-time", "600", "-o", dst + ".part", url])
    if r.returncode == 0:
        os.replace(dst + ".part", dst)
        return 1
    print("помилка", r.returncode, url, flush=True)
    return 0


with cf.ThreadPoolExecutor(6) as ex:
    n = sum(ex.map(get, jobs))
print(f"завантажено {n} з {len(jobs)}", flush=True)
