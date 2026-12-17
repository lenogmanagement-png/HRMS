"""Rasterise scanned payroll pages in memory. No file paths from requests."""
import resource, sys, subprocess, re, io
resource.setrlimit(resource.RLIMIT_AS,(1024**3,1024**3))
resource.setrlimit(resource.RLIMIT_CPU,(13,13))
sys.path.insert(0,sys.argv[1])
from PIL import Image
from tesserocr import PyTessBaseAPI
pdf=sys.stdin.buffer.read()
def run(*cmd):
    return subprocess.check_output(cmd,input=pdf,timeout=4)
pages=int(re.search(rb"Pages:\s+(\d+)",run("pdfinfo","-"))[1])
if not 1<=pages<=12:
    sys.exit(1)
with PyTessBaseAPI(path=sys.argv[1],lang="eng") as api:
    for i in range(1,pages+1):
        data=run("pdftoppm","-f",str(i),"-l",str(i),"-singlefile","-scale-to","2100","-png","-")
        api.SetImage(Image.open(io.BytesIO(data)))
        print(api.GetUTF8Text())
