/** Fixed worker-only programs. Never interpolate document input into Python code. */
export const PREPARE_PRESS_PDF = String.raw`
import sys, json, math
from pypdf import PdfReader, PdfWriter, __version__
from pypdf.generic import DictionaryObject, NameObject, ArrayObject, FloatObject, NumberObject, BooleanObject, DecodedStreamObject, ContentStream, RectangleObject
if int(__version__.split('.')[0]) < 5: raise ValueError('pypdf 5 or newer is required')
source, target, config, report_path = sys.argv[1:]
s = json.load(open(config))
source_file = open(source, 'rb')
r = PdfReader(source_file, strict=True)
if r.is_encrypted or not 0 < len(r.pages) <= 2000: raise ValueError('PDF page limit')
w = PdfWriter()
w.clone_document_from_reader(r)
# clone_document_from_reader copies the object graph, not the file header.
# Keeping the writer's 1.3 default would misdeclare SVG masks/transparency.
w.pdf_header = r.pdf_header
for key in ['/OpenAction', '/AA', '/Names', '/AcroForm']:
    w._root_object.pop(key, None)
matched = [0] * len(s['inks'])
# Chromium writes some DeviceRGB operands to four decimals (e.g. 86/255
# becomes .3373). Accept the exact rounded representation in addition to
# the existing high-precision match, without widening the tolerance band.
def ink_sample(ink):
    channels = [int(ink['sourceRgb'][j:j+2],16)/255 for j in (1,3,5)]
    return [(v, round(v,4)) for v in channels]
ink_samples = [ink_sample(ink) for ink in s['inks']]
seen = set()
operations = 0
source_gamut_colors = {}
source_gamut_skipped = 0
def num(x): return FloatObject(float(x))
def array(xs): return ArrayObject([num(x) for x in xs])
# pdfwrite rasterizes RGB shadings when converting to CMYK. Keep the geometry,
# stitching bounds and pattern matrices; replace only the colour functions of
# simple axial/radial gradients emitted by Chromium. Never execute PDF code.
gradient_transform = None
gradient_samples = 0
def segment(f):
    if (not isinstance(f, DictionaryObject) or f.get('/FunctionType') != 2 or f.get('/N') != 1
        or f.get('/Domain') != [0,1] or '/Range' in f): return None
    ends = [f.get('/C0'), f.get('/C1')]
    if not all(isinstance(c, ArrayObject) and len(c)==3 and
               all(isinstance(x,(NumberObject,FloatObject)) and 0<=x<=1 for x in c) for c in ends): return None
    return ends

def convert_segment(ends, luminosity):
    global gradient_transform
    start, end = ends
    if luminosity:
        # Skia encodes the opacity ramp as neutral RGB in a luminosity group.
        # These are coverage values, not inks. Do not colour-manage them.
        return DictionaryObject({NameObject('/FunctionType'): NumberObject(2), NameObject('/N'): NumberObject(1),
            NameObject('/Domain'): array([0,1]), NameObject('/C0'): array(start[:1]), NameObject('/C1'): array(end[:1])})
    if gradient_transform is None:
        intent = {'perceptual':0, 'relative':1, 'saturation':2, 'absolute':3}[s['intent']]
        gradient_transform = ImageCms.buildTransformFromOpenProfiles(ImageCms.createProfile('sRGB'),
            ImageCms.getOpenProfile('output.icc'), 'RGB', 'CMYK', renderingIntent=intent,
            flags=0x2000 if s['blackPointCompensation'] else 0) # cmsFLAGS_BLACKPOINTCOMPENSATION
    # ICC conversion is nonlinear; converting just the endpoints changes the
    # middle of a gradient. A 1-D sampled PDF function is resolution-independent.
    rgb = bytes(round(a*(255-i)+b*i) for i in range(256) for a,b in zip(start,end))
    samples = ImageCms.applyTransform(Image.frombytes('RGB',(256,1),rgb), gradient_transform)
    result = DecodedStreamObject()
    result.set_data(samples.tobytes())
    result.update({NameObject('/FunctionType'): NumberObject(0), NameObject('/Domain'): array([0,1]),
        NameObject('/Range'): array([0,1]*4), NameObject('/Size'): ArrayObject([NumberObject(256)]),
        NameObject('/BitsPerSample'): NumberObject(8)})
    return w._add_object(result)

def convert_shading(shade, luminosity):
    global gradient_samples
    if (shade.get('/ShadingType') not in (2,3) or shade.get('/ColorSpace')!='/DeviceRGB'
        or '/Background' in shade or '/Function' not in shade): return
    f = shade['/Function']
    if not isinstance(f, DictionaryObject): return
    stitched = f.get('/FunctionType')==3
    if stitched:
        if '/Range' in f or '/Functions' not in f or not 1<=len(f['/Functions'])<=256: return
        parts = [segment(t.get_object()) for t in f['/Functions']]
    else: parts = [segment(f)]
    if not all(parts): return
    if luminosity and any(c[0]!=c[1] or c[1]!=c[2] for pair in parts for c in pair): return
    gradient_samples += len(parts)*256
    if gradient_samples > 1048576: raise ValueError('PDF gradient sample limit')
    functions = [convert_segment(pair, luminosity) for pair in parts]
    if stitched:
        converted = DictionaryObject(dict(f))
        converted[NameObject('/Functions')] = ArrayObject(functions)
    else: converted = functions[0]
    shade[NameObject('/Function')] = converted
    shade[NameObject('/ColorSpace')] = NameObject('/DeviceGray' if luminosity else '/DeviceCMYK')

# A form, pattern or soft mask can own a separate resource dictionary. Do not
# overwrite shared functions or leak a conversion into a different colour space.
gradient_seen = set()
gradient_uses = {}
def record_shade(shade, mode):
    gradient_uses.setdefault(id(shade), (shade, set()))[1].add(mode)
def gradients(res, luminosity=False, depth=0):
    if depth>16: raise ValueError('PDF shading resource depth')
    key = (id(res), luminosity)
    if key in gradient_seen: return
    gradient_seen.add(key)
    def entries(key):
        if key in res: return res[key].values()
        return ()
    def descend(obj, mask):
        if '/Resources' in obj: gradients(obj['/Resources'], mask, depth+1)
    defaults = res.get('/ColorSpace', DictionaryObject()).get_object()
    mode = None if any(k in defaults for k in ('/DefaultRGB','/DefaultGray','/DefaultCMYK')) else luminosity
    for ref in entries('/Shading'): record_shade(ref.get_object(), mode)
    for ref in entries('/Pattern'):
        pattern = ref.get_object()
        if pattern.get('/PatternType')==2: record_shade(pattern['/Shading'], mode)
        else: descend(pattern, luminosity)
    for ref in entries('/XObject'):
        obj = ref.get_object()
        if obj.get('/Subtype')=='/Form': descend(obj, luminosity)
    for ref in entries('/ExtGState'):
        state = ref.get_object()
        if '/SMask' in state:
            mask = state['/SMask']
            if isinstance(mask, DictionaryObject) and '/G' in mask:
                descend(mask['/G'], mask.get('/S')=='/Luminosity')

def rewrite(obj, resources, depth=0):
    global operations, source_gamut_skipped
    if depth > 16: raise ValueError('PDF resource depth')
    identity = id(obj)
    if identity in seen: return
    seen.add(identity)
    colors = DictionaryObject(dict(resources.get('/ColorSpace', DictionaryObject()).get_object()))
    states = DictionaryObject(dict(resources.get('/ExtGState', DictionaryObject()).get_object()))
    resources[NameObject('/ColorSpace')] = colors
    resources[NameObject('/ExtGState')] = states
    # Reserve names without replacing any source resource.
    prefix = '/OMIPress'
    while any(str(k).startswith(prefix) for k in list(colors) + list(states)): prefix += 'X'
    gs_cache = {}
    def gs(stroke, flag, mode):
        key = (stroke, flag, mode)
        if key not in gs_cache:
            name = NameObject(prefix + 'G' + str(len(gs_cache)))
            states[name] = w._add_object(DictionaryObject({NameObject('/Type'): NameObject('/ExtGState'),
                NameObject('/OP' if stroke else '/op'): BooleanObject(flag), NameObject('/OPM'): NumberObject(mode)}))
            gs_cache[key] = name
        return ([gs_cache[key]], b'gs')
    spot_names = {}
    for i, ink in enumerate(s['inks']):
        if ink['kind'] != 'spot': continue
        f = DictionaryObject({NameObject('/FunctionType'): NumberObject(2), NameObject('/Domain'): array([0,1]),
            NameObject('/C0'): array([0,0,0,0]), NameObject('/C1'): array([x/100 for x in ink['cmyk']]), NameObject('/N'): NumberObject(1)})
        name = NameObject(prefix + 'S' + str(i))
        colors[name] = ArrayObject([NameObject('/Separation'), NameObject('/' + ink['name']), NameObject('/DeviceCMYK'), w._add_object(f)])
        spot_names[i] = name
    stream = obj.get_contents() if hasattr(obj, 'get_contents') else obj
    if stream is not None:
        stream = ContentStream(stream, w)
        out = []
        raw = [False, False] # fill, stroke source overprint
        raw_mode = 0
        selected = [None, None]
        spaces = ['/DeviceGray', '/DeviceGray']
        stack = []
        for args, op in stream.operations:
            operations += 1
            if operations > 2000000: raise ValueError('PDF operation limit')
            if op == b'q': stack.append((raw[:], selected[:], spaces[:], raw_mode))
            elif op == b'Q' and stack: raw, selected, spaces, raw_mode = stack.pop()
            if op == b'gs' and args:
                original = states.get(args[0])
                if original:
                    original = original.get_object()
                    if '/OPM' in original: raw_mode=int(original['/OPM'])
                    if '/OP' in original:
                        raw[1] = bool(original['/OP'].value)
                        raw[0] = bool(original.get('/op', original['/OP']).value)
                    elif '/op' in original: raw[0] = bool(original['/op'].value)
                out.append((args, op))
                for channel in [0,1]:
                    flag = selected[channel] if selected[channel] is not None else raw[channel]
                    out.append(gs(channel == 1, flag if s['overprint'] == 'preserve' else False, (1 if any(x is True for x in selected) else raw_mode) if s['overprint']=='preserve' else 0))
                continue
            if op in [b'rg', b'RG', b'g', b'G', b'k', b'K', b'cs', b'CS', b'sc', b'SC', b'scn', b'SCN']:
                stroke = op in [b'RG',b'G',b'K',b'CS',b'SC',b'SCN']; ch = int(stroke)
                selected[ch] = None
                replacement = None
                if op in [b'rg', b'RG']: spaces[ch] = '/DeviceRGB'
                elif op in [b'g', b'G']: spaces[ch] = '/DeviceGray'
                elif op in [b'k', b'K']: spaces[ch] = '/DeviceCMYK'
                elif op in [b'cs', b'CS']: spaces[ch] = str(args[0])
                is_rgb = op in [b'rg', b'RG', b'sc', b'SC', b'scn', b'SCN'] and spaces[ch] == '/DeviceRGB' and len(args) == 3
                if is_rgb:
                    rgb = [float(x) for x in args]
                    for i, ink in enumerate(s['inks']):
                        if all(abs(a-b) <= 0.00002 or a == rounded for a,(b,rounded) in zip(rgb,ink_samples[i])):
                            matched[i] += 1
                            selected[ch] = bool(ink['overprint'])
                            if ink['kind'] == 'spot': replacement = [([spot_names[i]], b'CS' if stroke else b'cs'), ([num(1)], b'SCN' if stroke else b'scn')]
                            else: replacement = [(array([x/100 for x in ink['cmyk']]), b'K' if stroke else b'k')]
                            break
                    if replacement is None and s['preserveBlack'] and max(abs(x) for x in rgb) < 0.000001:
                        replacement = [([num(0)], b'G' if stroke else b'g')]
                    if replacement is None and min(rgb) >= 0.999999: selected[ch] = False # white must knock out
                    # Explicit unmapped DeviceRGB declarations only; not a paint or image census.
                    if replacement is None and '/DefaultRGB' not in colors and all(math.isfinite(x) and 0 <= x <= 1 for x in rgb):
                        key = tuple(round(x*65535) for x in rgb)
                        if key in source_gamut_colors or len(source_gamut_colors) < 256:
                            source_gamut_colors[key] = source_gamut_colors.get(key, 0) + 1
                        else: source_gamut_skipped += 1
                    else: source_gamut_skipped += 1
                if op in [b'g', b'G'] and float(args[0]) >= 0.999999: selected[ch] = False
                if op in [b'k', b'K'] and max(float(x) for x in args) <= 0.000001: selected[ch] = False
                out.extend(replacement if replacement is not None else [(args, (b'RG' if stroke else b'rg') if is_rgb else op)])
                flag = selected[ch] if selected[ch] is not None else raw[ch]
                out.append(gs(stroke, flag if s['overprint'] == 'preserve' else False, (1 if any(x is True for x in selected) else raw_mode) if s['overprint']=='preserve' else 0))
                continue
            out.append((args,op))
        stream.operations = out
        stream.get_data()
        if hasattr(obj, 'replace_contents'): obj.replace_contents(stream)
        else: obj.set_data(stream.get_data())
    for value in resources.get('/XObject', {}).get_object().values() if '/XObject' in resources else []:
        form = value.get_object()
        if form.get('/Subtype') == '/Form':
            form_resources = DictionaryObject(dict(form.get('/Resources', resources).get_object()))
            form[NameObject('/Resources')] = form_resources
            rewrite(form, form_resources, depth+1)
# Collect before mutation: the same shading can be reused by an ink layer
# and a soft mask. Leave ambiguous and colour-managed resources to pdfwrite.
for page in w.pages:
    if '/Resources' in page: gradients(page['/Resources'])
if gradient_uses:
    try:
        from PIL import Image, ImageCms
    except ImportError:
        # Older installations may only have pypdf. Preserve their GS path.
        print('Pillow/LittleCMS unavailable; delegating shading conversion to Ghostscript', file=sys.stderr)
    else:
        for shade, modes in gradient_uses.values():
            if len(modes)==1 and None not in modes: convert_shading(shade, next(iter(modes)))
mark_pages = []
for page in w.pages:
    page.pop('/Annots', None); page.pop('/AA', None)
    resources = DictionaryObject(dict(page.get('/Resources', DictionaryObject()).get_object()))
    page[NameObject('/Resources')] = resources
    rewrite(page, resources)
    media = [float(x) for x in page.mediabox]
    bleed = s['bleedMm'] * 72 / 25.4
    if '/TrimBox' in page:
        trim = [float(x) for x in page['/TrimBox']]
    else:
        # Input is rendered with marks:none and exactly this CSS bleed.
        trim = [media[0]+bleed, media[1]+bleed, media[2]-bleed, media[3]-bleed]
    box = [trim[0]-bleed, trim[1]-bleed, trim[2]+bleed, trim[3]+bleed]
    if not all(math.isfinite(x) for x in trim+box) or trim[2]-trim[0] < 10 or trim[3]-trim[1] < 10: raise ValueError('Page geometry')
    if box[0] < media[0]-.5 or box[1] < media[1]-.5 or box[2] > media[2]+.5 or box[3] > media[3]+.5: raise ValueError('Missing source bleed')
    page.trimbox = RectangleObject(trim); page.bleedbox = RectangleObject(box)
    page.pop('/ArtBox', None)
    mark_cfg = s.get('marks', {})
    fold_marks = mark_cfg.get('foldMarks', [])
    active = [kind for kind in ['registrationMarks','bleedMarks','colorBars','grayScale','pageInformation'] if mark_cfg.get(kind,False)]
    if s['cropMarks']: active.insert(0,'cropMarks')
    if fold_marks: active.append('foldMarks')
    if active:
        mm = 72 / 25.4
        gap = mark_cfg.get('offsetMm',1.1) * mm
        length = mark_cfg.get('lengthMm',4.2) * mm
        weight = mark_cfg.get('lineWidthPt',.25)
        radius = 3 * mm
        # Geometric marks occupy the first outside band; controls have their own
        # rows above it, with page information below it. Never scale a patch to fit.
        band = gap + max(length, 2*radius if mark_cfg.get('registrationMarks') else 0) + weight/2 + mm
        needs_reg = s['cropMarks'] or mark_cfg.get('registrationMarks') or mark_cfg.get('bleedMarks') or fold_marks
        colors = page['/Resources']['/ColorSpace']
        reg = NameObject('/OMIRegistration')
        while reg in colors: reg = NameObject(str(reg)+'X')
        if needs_reg:
            function = DictionaryObject({NameObject('/FunctionType'):NumberObject(2),NameObject('/Domain'):array([0,1]),NameObject('/C0'):array([0,0,0,0]),NameObject('/C1'):array([1,1,1,1]),NameObject('/N'):NumberObject(1)})
            colors[reg] = ArrayObject([NameObject('/Separation'),NameObject('/All'),NameObject('/DeviceCMYK'),w._add_object(function)])
        states = page['/Resources']['/ExtGState']
        state_name = NameObject('/OMIMarkState')
        while state_name in states: state_name = NameObject(str(state_name)+'X')
        states[state_name] = w._add_object(DictionaryObject({NameObject('/Type'):NameObject('/ExtGState'),NameObject('/OP'):BooleanObject(False),NameObject('/op'):BooleanObject(False),NameObject('/OPM'):NumberObject(0)}))
        # PDF numeric operands require decimal notation, including coordinates near zero.
        marks = [f'/Artifact << /Type /Page >> BDC q {state_name} gs {weight:.8f} w']
        if needs_reg: marks.append(f'{reg} CS 1 SCN')
        bounds = []
        def outside(rect):
            x0,y0,x1,y1 = rect
            if not all(math.isfinite(n) for n in rect) or not (x1 <= box[0] or x0 >= box[2] or y1 <= box[1] or y0 >= box[3]): raise ValueError('Printer mark enters bleed')
            bounds.append(rect)
        def line(x0,y0,x1,y1,dashed=False):
            outside([min(x0,x1)-weight/2,min(y0,y1)-weight/2,max(x0,x1)+weight/2,max(y0,y1)+weight/2])
            marks.append(f'{"[2 2]" if dashed else "[]"} 0 d {x0:.8f} {y0:.8f} m {x1:.8f} {y1:.8f} l S')
        def corners(rect,dashed=False):
            for x in [rect[0],rect[2]]:
                line(x,box[1]-gap,x,box[1]-gap-length,dashed)
                line(x,box[3]+gap,x,box[3]+gap+length,dashed)
            for y in [rect[1],rect[3]]:
                line(box[0]-gap,y,box[0]-gap-length,y,dashed)
                line(box[2]+gap,y,box[2]+gap+length,y,dashed)
        if s['cropMarks']: corners(trim)
        if mark_cfg.get('bleedMarks'): corners(box,True)
        if mark_cfg.get('registrationMarks'):
            for x,y in [((trim[0]+trim[2])/2,box[1]-gap-radius),((trim[0]+trim[2])/2,box[3]+gap+radius),
                        (box[0]-gap-radius,(trim[1]+trim[3])/2),(box[2]+gap+radius,(trim[1]+trim[3])/2)]:
                outside([x-radius-weight/2,y-radius-weight/2,x+radius+weight/2,y+radius+weight/2])
                k = radius * .55228475
                marks.append(f'[] 0 d {x+radius:.8f} {y:.8f} m {x+radius:.8f} {y+k:.8f} {x+k:.8f} {y+radius:.8f} {x:.8f} {y+radius:.8f} c {x-k:.8f} {y+radius:.8f} {x-radius:.8f} {y+k:.8f} {x-radius:.8f} {y:.8f} c {x-radius:.8f} {y-k:.8f} {x-k:.8f} {y-radius:.8f} {x:.8f} {y-radius:.8f} c {x+k:.8f} {y-radius:.8f} {x+radius:.8f} {y-k:.8f} {x+radius:.8f} {y:.8f} c S')
                line(x-radius,y,x+radius,y); line(x,y-radius,x,y+radius)
        fold_start = band
        if fold_marks: band += length + mm
        for fold in fold_marks:
            if fold['axis']=='vertical':
                if not .5 <= fold['positionMm'] <= (trim[2]-trim[0])/mm-.5: raise ValueError('Fold mark outside trimmed width')
                x = trim[0]+fold['positionMm']*mm
                line(x,box[1]-fold_start,x,box[1]-fold_start-length,True); line(x,box[3]+fold_start,x,box[3]+fold_start+length,True)
            else:
                if not .5 <= fold['positionMm'] <= (trim[3]-trim[1])/mm-.5: raise ValueError('Fold mark outside trimmed height')
                y = trim[3]-fold['positionMm']*mm
                line(box[0]-fold_start,y,box[0]-fold_start-length,y,True); line(box[2]+fold_start,y,box[2]+fold_start+length,y,True)
        patches = []
        if mark_cfg.get('colorBars'):
            for tint in [1,.5]:
                for ch,name in enumerate(['C','M','Y','K']):
                    color=[0,0,0,0]; color[ch]=tint
                    patches.append((name+str(int(tint*100)),color,None))
            for i,ink in enumerate(s['inks']):
                if ink['kind']=='spot': patches.append(('S'+str(1+sum(x['kind']=='spot' for x in s['inks'][:i])),None,i))
        color_count = len(patches)
        if mark_cfg.get('grayScale'):
            for t in range(0,101,10): patches.append(('G'+str(t),[0,0,0,t/100],None))
        font = None
        if patches or mark_cfg.get('pageInformation'):
            fonts = DictionaryObject(dict(page['/Resources'].get('/Font',DictionaryObject()).get_object()))
            page['/Resources'][NameObject('/Font')] = fonts
            font=NameObject('/OMIMarkFont')
            while font in fonts: font=NameObject(str(font)+'X')
            fonts[font] = w._add_object(DictionaryObject({NameObject('/Type'):NameObject('/Font'),NameObject('/Subtype'):NameObject('/Type1'),NameObject('/BaseFont'):NameObject('/Courier')}))
        def text(label,x,y,size):
            # Fixed-width font and bounded ASCII labels: no document text or executable PDF input.
            outside([x,y-size*.3,x+len(label)*size*.6,y+size])
            marks.append(f'0 g BT {font} {size:.8f} Tf 1 0 0 1 {x:.8f} {y:.8f} Tm <{label.encode("ascii").hex()}> Tj ET')
        patch = 5 * mm; pitch = 6 * mm; row_height = 8 * mm
        columns = max(1,int((trim[2]-trim[0]+mm)//pitch))
        for i,(label,color,spot_index) in enumerate(patches):
            x=trim[0]+(i%columns)*pitch; y=box[3]+band+(i//columns)*row_height
            outside([x,y,x+patch,y+patch])
            if spot_index is None: marks.append(' '.join(f'{v:.8f}' for v in color)+' k')
            else:
                # Reuse the same named separation and alternate as manuscript swatches.
                name=NameObject('/OMIControlSpot'+str(spot_index))
                while name in colors: name=NameObject(str(name)+'X')
                ink=s['inks'][spot_index]
                f=DictionaryObject({NameObject('/FunctionType'):NumberObject(2),NameObject('/Domain'):array([0,1]),NameObject('/C0'):array([0,0,0,0]),NameObject('/C1'):array([v/100 for v in ink['cmyk']]),NameObject('/N'):NumberObject(1)})
                colors[name]=ArrayObject([NameObject('/Separation'),NameObject('/'+ink['name']),NameObject('/DeviceCMYK'),w._add_object(f)])
                marks.append(f'{name} cs 1 scn')
            marks.append(f'{x:.8f} {y:.8f} {patch:.8f} {patch:.8f} re f')
            text(label,x,y+patch+1,3.5)
        label = ''
        if mark_cfg.get('pageInformation'):
            label = f'OMI | {len(mark_pages)+1}/{len(w.pages)} | {s["standard"].upper()} | {s["condition"].upper()}'
            count=max(1,int((trim[2]-trim[0])/(6*.6)))
            for row,start in enumerate(range(0,len(label),count)):
                text(label[start:start+count],trim[0],box[1]-band-6-row*8,6)
        marks.append('Q EMC')
        if not bounds: raise ValueError('No printer marks drawn')
        media_marks = [min(box[0],min(b[0] for b in bounds))-mm,min(box[1],min(b[1] for b in bounds))-mm,
                       max(box[2],max(b[2] for b in bounds))+mm,max(box[3],max(b[3] for b in bounds))+mm]
        page.mediabox=RectangleObject(media_marks); page.cropbox=page.mediabox
        old=page.get_contents()
        combined=DecodedStreamObject()
        clipped=f'q {box[0]:.8f} {box[1]:.8f} {box[2]-box[0]:.8f} {box[3]-box[1]:.8f} re W n\n'.encode('ascii')+(old.get_data() if old is not None else b'')+b'\nQ\n'
        combined.set_data(clipped+('\n'.join(marks)).encode('ascii')); page.replace_contents(combined)
        mark_pages.append({'types':active,'outsideBleed':True,'elementCount':len(bounds),'colorPatchCount':color_count,
                           'grayPatchCount':len(patches)-color_count,'foldMarkCount':len(fold_marks),'pageInformation':label,
                           'slugMm':[round((box[0]-media_marks[0])/mm,3),round((box[1]-media_marks[1])/mm,3),round((media_marks[2]-box[2])/mm,3),round((media_marks[3]-box[3])/mm,3)]})
    else:
        mark_pages.append({'types':[],'outsideBleed':True,'elementCount':0,'colorPatchCount':0,'grayPatchCount':0,'foldMarkCount':0,'pageInformation':''})
with open(target, 'wb') as f: w.write(f)
json.dump({'printerMarks':mark_pages,'spotControlPatches':[{'label':'S'+str(i+1),'name':ink['name']} for i,ink in enumerate([x for x in s['inks'] if x['kind']=='spot'])] if s.get('marks',{}).get('colorBars') else [],'matchedVectorColors': matched, 'sourceGamutPalette': [{'rgb16':list(rgb),'declarations':count} for rgb,count in sorted(source_gamut_colors.items())], 'sourceGamutSkipped':source_gamut_skipped, 'pageCount':len(w.pages),'sourceTitle':str((r.metadata or {}).get('/Title','OMI press publication'))[:500]}, open(report_path,'w'))
`;

export const INSPECT_PRESS_PDF = String.raw`
import sys, json, hashlib, math, re, xml.etree.ElementTree as ET
from pypdf import PdfReader, __version__
from pypdf.generic import DictionaryObject, StreamObject
pdf, target, config = sys.argv[1:]
s = json.load(open(config)); pdf_file = open(pdf, 'rb'); r = PdfReader(pdf_file, strict=True)
if r.is_encrypted or not 0 < len(r.pages) <= 2000: raise ValueError('PDF envelope')
root = r.trailer['/Root']
def pdf_version(value, prefix):
    match=re.fullmatch(re.escape(prefix)+r'(\d+)\.(\d+)',str(value))
    if not match: raise ValueError('Invalid PDF version declaration')
    return tuple(int(part) for part in match.groups())
version=pdf_version(r.pdf_header,'%PDF-')
if '/Version' in root: version=max(version,pdf_version(root['/Version'],'/'))
if s['standard']=='pdfx-4' and version<(1,6): raise ValueError('PDF/X-4 requires PDF version 1.6 or newer')
if any(k in root for k in ['/OpenAction','/AA','/AcroForm']): raise ValueError('Active PDF')
intents = root.get('/OutputIntents',[])
if len(intents) != 1: raise ValueError('OutputIntent count')
intent = intents[0].get_object()
icc = intent['/DestOutputProfile'].get_object().get_data()
if intent.get('/S') != '/GTS_PDFX' or hashlib.sha256(icc).hexdigest() != s['iccSha256']: raise ValueError('OutputIntent mismatch')
expected = 'PDF/X-4' if s['standard']=='pdfx-4' else 'PDF/X-1:2001'
if s['standard']=='pdfx-1a' and r.metadata.get('/GTS_PDFXConformance')!='PDF/X-1a:2001': raise ValueError('PDF/X-1a conformance identifier')
if str(r.metadata.get('/GTS_PDFXVersion','')) != expected or str(r.metadata.get('/Trapped','')) not in ['/False','/True']: raise ValueError('PDF/X identification')
if '/ID' not in r.trailer: raise ValueError('Missing document identifier')
if s['standard']=='pdfx-4':
    if '/Metadata' not in root: raise ValueError('Missing PDF/X-4 metadata')
    packet=root['/Metadata'].get_object().get_data()
    if len(packet)>2097152: raise ValueError('XMP metadata limit')
    xml=ET.fromstring(packet); key='{http://www.npes.org/pdfx/ns/id/}GTS_PDFXVersion'
    values=[el.attrib[key] for el in xml.iter() if key in el.attrib]+[el.text for el in xml.iter(key)]
    if values!=['PDF/X-4']: raise ValueError('PDF/X-4 XMP identification')
fonts = set(); spots = set(); visited = set(); checked = set(); checked_fonts = set(); images=[]; overprints=0; registration=False
def resolved(value): return value.get_object() if hasattr(value, 'get_object') else value
def dictionary(value):
    value = resolved(value)
    if not isinstance(value, DictionaryObject): raise ValueError('Invalid PDF resource dictionary')
    return value
def group_check(obj):
    group = obj.get('/Group')
    if group is not None and dictionary(group).get('/S') == '/Transparency' and s['standard']=='pdfx-1a':
        raise ValueError('Transparency group remains in PDF/X-1a')
def color_check(color, res, depth=0):
    global registration
    if depth>16: raise ValueError('Color space depth')
    color=resolved(color)
    if isinstance(color,list) and color:
        if color[0]=='/Separation' and len(color)>1:
            if color[1]=='/All': registration=True
            elif color[1]!='/None': spots.add(str(color[1])[1:])
        elif color[0]=='/DeviceN' and len(color)>1:
            for name in resolved(color[1]):
                if name=='/All': registration=True
                elif name not in ['/None','/Cyan','/Magenta','/Yellow','/Black']: spots.add(str(name)[1:])
        elif color[0] in ['/Indexed','/Pattern'] and len(color)>1: color_check(color[1],res,depth+1)
    elif isinstance(color,str) and color in dictionary(res.get('/ColorSpace',DictionaryObject())):
        color_check(dictionary(res['/ColorSpace'])[color],res,depth+1)
def font_check(f, res, depth, mask):
    f=dictionary(f)
    key=(id(f),mask)
    if key in checked_fonts: return
    checked_fonts.add(key)
    if f.get('/Subtype') == '/Type3':
        # Type 3 glyphs are stream programs; their own resources can contain
        # Forms, patterns and masks just like page content.
        programs = resolved(f.get('/CharProcs'))
        if not isinstance(programs, DictionaryObject) or not programs or not all(isinstance(resolved(proc), StreamObject) for proc in programs.values()):
            raise ValueError('Missing embedded Type 3 glyph programs')
        local=dictionary(f.get('/Resources',res))
        resources_check(local,depth+1,mask)
        for proc in programs.values(): object_check(proc,local,depth+1,mask)
        fonts.add(('Type3',id(f)))
        return
    for font in resolved(f.get('/DescendantFonts',[f])):
        font=dictionary(font); d=font.get('/FontDescriptor')
        if not d or not any(k in dictionary(d) for k in ['/FontFile','/FontFile2','/FontFile3']): raise ValueError('Unembedded font')
        fonts.add(str(font.get('/BaseFont','unknown')))
def state_check(state, res, depth, mask):
    global overprints
    state=dictionary(state)
    soft=resolved(state.get('/SMask','/None'))
    if s['standard']=='pdfx-1a' and (any(float(state.get(k,1))!=1 for k in ['/CA','/ca']) or soft!='/None' or state.get('/BM','/Normal') not in ['/Normal','/Compatible']):
        raise ValueError('Transparency remains in PDF/X-1a')
    if not mask and any(bool(state[k].value) for k in ['/OP','/op'] if k in state): overprints+=1
    if '/Font' in state: font_check(resolved(state['/Font'])[0],res,depth,mask)
    if soft!='/None':
        soft=dictionary(soft)
        group=resolved(soft.get('/G'))
        if soft.get('/S') not in ['/Alpha','/Luminosity'] or not isinstance(group,StreamObject) or group.get('/Subtype')!='/Form':
            raise ValueError('Invalid PDF soft mask group')
        # A luminosity mask is coverage data, not a process-colour image or
        # an additional spot plate. Still inspect all of its font/resources.
        object_check(group,res,depth+1,True)
def object_check(obj, res, depth=0, mask=False):
    if depth>16: raise ValueError('Resource depth')
    obj=dictionary(obj)
    key=(id(obj),mask)
    if key in checked: return
    checked.add(key)
    group_check(obj)
    if obj.get('/Subtype')=='/Image':
        soft=resolved(obj.get('/SMask','/None'))
        if s['standard']=='pdfx-1a' and (soft!='/None' or resolved(obj.get('/SMaskInData',0))!=0):
            raise ValueError('Image transparency remains in PDF/X-1a')
        if soft!='/None':
            if not isinstance(soft,StreamObject) or soft.get('/Subtype')!='/Image': raise ValueError('Invalid image soft mask')
            object_check(soft,res,depth+1,True)
        hard=resolved(obj.get('/Mask'))
        if isinstance(hard,StreamObject): object_check(hard,res,depth+1,True)
        stencil=resolved(obj.get('/ImageMask')); is_stencil=bool(stencil.value) if hasattr(stencil,'value') else bool(stencil)
        if not is_stencil and not mask:
            color=resolved(obj.get('/ColorSpace'))
            if isinstance(color,str) and color in dictionary(res.get('/ColorSpace',DictionaryObject())): color=resolved(dictionary(res['/ColorSpace'])[color])
            if isinstance(color,list) and color and color[0]=='/Indexed': color=resolved(color[1])
            if isinstance(color,list) and color and color[0]=='/ICCBased':
                n=int(resolved(color[1]).get('/N',0))
                if n not in [1,4]: raise ValueError('RGB image remains after CMYK conversion')
                images.append('ICCBased-'+str(n))
            elif color in ['/DeviceGray','/DeviceCMYK']: images.append(str(color))
            else: raise ValueError('Unsupported output image space')
    if '/Resources' in obj: resources_check(obj['/Resources'],depth,mask)
    if obj.get('/PatternType')==2:
        if '/ExtGState' in obj: state_check(obj['/ExtGState'],res,depth+1,mask)
        shading=dictionary(obj.get('/Shading'))
        if not mask and '/ColorSpace' in shading: color_check(shading['/ColorSpace'],res)
def resources_check(res, depth=0, mask=False):
    if depth>16: raise ValueError('Resource depth')
    res=dictionary(res)
    key=(id(res),mask)
    if key in visited: return
    visited.add(key)
    for state in dictionary(res.get('/ExtGState',DictionaryObject())).values(): state_check(state,res,depth,mask)
    for font in dictionary(res.get('/Font',DictionaryObject())).values(): font_check(font,res,depth,mask)
    if not mask:
        for color in dictionary(res.get('/ColorSpace',DictionaryObject())).values(): color_check(color,res)
        for shading in dictionary(res.get('/Shading',DictionaryObject())).values():
            shading=dictionary(shading)
            if '/ColorSpace' in shading: color_check(shading['/ColorSpace'],res)
    for obj in dictionary(res.get('/XObject',DictionaryObject())).values(): object_check(obj,res,depth+1,mask)
    for pattern in dictionary(res.get('/Pattern',DictionaryObject())).values(): object_check(pattern,res,depth+1,mask)
pages=[]
for page in r.pages:
    if page.get('/Annots') or page.get('/AA'): raise ValueError('Annotations')
    group_check(page)
    if '/TrimBox' not in page or '/BleedBox' not in page or '/ArtBox' in page: raise ValueError('Missing page boxes: '+str(list(page.keys())))
    m,b,t = [[float(x) for x in box] for box in [page.mediabox,page.bleedbox,page.trimbox]]
    if not all(math.isfinite(x) for x in m+b+t) or not (m[0]-.1<=b[0]<=t[0]<t[2]<=b[2]<=m[2]+.1 and m[1]-.1<=b[1]<=t[1]<t[3]<=b[3]<=m[3]+.1): raise ValueError('Invalid page boxes')
    pages.append({'mediaMm':[round((m[2]-m[0])*25.4/72,3),round((m[3]-m[1])*25.4/72,3)],'trimMm':[round((t[2]-t[0])*25.4/72,3),round((t[3]-t[1])*25.4/72,3)],'bleedMm':round(min(t[0]-b[0],t[1]-b[1],b[2]-t[2],b[3]-t[3])*25.4/72,3)})
    resources_check(page.get('/Resources',DictionaryObject()))
json.dump({'pages':pages,'registrationColorUsed':registration,'processImageCount':len(images),'imageColorSpaces':sorted(set(images)),'overprintStateCount':overprints,'pdfLibrary':{'name':'pypdf','version':__version__},'embeddedFontCount':len(fonts),'spotPlates':sorted(spots),'structuralChecks':'passed','independentPdfXValidation':'not-run'},open(target,'w'))
`;

/** Ghostscript 10.x uses ArtBox for PDF/X-1. Restore the renderer's physical
 * TrimBox/BleedBox after verifying that no resize or rotation took place. */
export const NORMALIZE_PRESS_BOXES = String.raw`
import sys, math, json, xml.etree.ElementTree as ET
from pypdf import PdfReader, PdfWriter
from pypdf.generic import RectangleObject, DecodedStreamObject, NameObject
source, converted, target, config = sys.argv[1:]
s=json.load(open(config))
source_file=open(source,'rb'); converted_file=open(converted,'rb')
a=PdfReader(source_file,strict=True); b=PdfReader(converted_file,strict=True)
if len(a.pages)!=len(b.pages): raise ValueError('Press page count changed')
w=PdfWriter(); w.clone_document_from_reader(b)
# Preserve the converter's PDF version as well as its cloned /Version entry.
w.pdf_header=b.pdf_header
if s['standard']=='pdfx-1a':
    w.add_metadata({'/GTS_PDFXVersion':'PDF/X-1:2001','/GTS_PDFXConformance':'PDF/X-1a:2001'})
    if '/Metadata' in w._root_object:
        packet=w._root_object['/Metadata'].get_object().get_data()
        if len(packet)>2097152: raise ValueError('XMP metadata limit')
        xml=ET.fromstring(packet)
        for el in xml.iter():
            if el.tag.endswith('}GTS_PDFXVersion'): el.text='PDF/X-1:2001'
            for key in el.attrib:
                if key.endswith('}GTS_PDFXVersion'): el.attrib[key]='PDF/X-1:2001'
        data=DecodedStreamObject(); data.set_data(ET.tostring(xml,encoding='utf-8',xml_declaration=True))
        data.update({NameObject('/Type'):NameObject('/Metadata'),NameObject('/Subtype'):NameObject('/XML')})
        w._root_object[NameObject('/Metadata')]=w._add_object(data)
for original,page in zip(a.pages,w.pages):
    x,y=[float(v) for v in original.mediabox[:2]]
    xx,yy=[float(v) for v in page.mediabox[:2]]
    if abs(float(original.mediabox.width-page.mediabox.width))>.1 or abs(float(original.mediabox.height-page.mediabox.height))>.1 or original.get('/Rotate',0)!=page.get('/Rotate',0): raise ValueError('Press page geometry changed')
    for name in ['trimbox','bleedbox']:
        rect=[float(v) for v in getattr(original,name)]
        setattr(page,name,RectangleObject([rect[0]+xx-x,rect[1]+yy-y,rect[2]+xx-x,rect[3]+yy-y]))
    page.pop('/ArtBox',None)
with open(target,'wb') as f: w.write(f)
`;
