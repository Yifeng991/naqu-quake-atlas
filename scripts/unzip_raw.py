"""安全解压 TPDC 下载的原始压缩包（白名单 + 文件名规范化）。

用法：python -I -B scripts/unzip_raw.py [data/raw/*/*.zip]   （不带参数时处理 data/raw/ 下全部压缩包）

为什么不直接 unzip：
1. TPDC 压缩包内文件名为 GBK 编码且未设 UTF-8 标志，直接解压会乱码；
2. 专题中曾发现压缩包混有 probe_trav.txt、"..%2f..%2ftmp%2fzqprobe.txt" 等与数据无关、疑似路径穿越探测的文件
   （人口数据集，本项目最终未使用），因此只按扩展名白名单提取 GIS 数据文件，并丢弃一切带目录穿越特征的条目；
3. 中文文件名统一改为 ASCII：每个数据集目录内按主文件体积从大到小命名为 <目录名> 或 <目录名>_<序号>，
   与 scripts/build_data.mjs 中的路径一致（如 rivers_0 = 河流线、rivers_1 = 湖泊面）。
"""
import glob
import io
import os
import re
import sys
import zipfile

OK_EXT = {'.shp', '.shx', '.dbf', '.prj', '.cpg', '.tif', '.tiff', '.tfw', '.ovr'}
BACKSLASH = chr(92)


def decoded_name(info):
    name = info.filename
    if not (info.flag_bits & 0x800):
        try:
            name = info.filename.encode('cp437').decode('gbk')
        except UnicodeError:
            pass
    return name.replace(BACKSLASH, '/')


def collect(zf, out, depth=0):
    for info in zf.infolist():
        if info.is_dir():
            continue
        name = decoded_name(info)
        base = os.path.basename(name)
        ext = os.path.splitext(base)[1].lower()
        if ext == '.zip' and depth < 2:
            collect(zipfile.ZipFile(io.BytesIO(zf.read(info))), out, depth + 1)
            continue
        suspicious = '..' in name or '%2f' in name.lower() or name.startswith('/')
        full_ext = base[base.find('.'):].lower() if '.' in base else ''
        if suspicious or ext not in OK_EXT or full_ext.endswith('.vat.dbf'):
            print('  skip', repr(name))
            continue
        out.append((base, zf.read(info)))


def main(paths):
    for zpath in paths:
        folder = os.path.dirname(zpath)
        dataset = os.path.basename(folder)
        files = []
        collect(zipfile.ZipFile(zpath), files)
        stems = {}
        for base, data in files:
            stem = base.split('.')[0]
            stems.setdefault(stem, []).append((base, data))
        non_ascii = [s for s in stems if not s.isascii()]
        non_ascii.sort(key=lambda s: max(len(d) for _, d in stems[s]), reverse=True)
        rename = {s: (dataset if len(non_ascii) == 1 else f'{dataset}_{i}') for i, s in enumerate(non_ascii)}
        for stem, items in stems.items():
            for base, data in items:
                new = rename.get(stem, stem) + base[len(stem):]
                new = re.sub(r'[^\w.\-]', '_', new)
                with open(os.path.join(folder, new), 'wb') as f:
                    f.write(data)
                print('  ok', dataset, '/', new, len(data))


if __name__ == '__main__':
    main(sys.argv[1:] or sorted(glob.glob(os.path.join('data', 'raw', '*', '*.zip'))))
