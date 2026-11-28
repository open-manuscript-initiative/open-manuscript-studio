/** Fixed worker-only programs. Never interpolate document input into Python code. */
export const PREPARE_PRESS_PDF = String.raw`
import sys, json, math
from pypdf import PdfReader, PdfWriter, __version__
from pypdf.generic import DictionaryObject, NameObject, ArrayObject, FloatObject, NumberObject, BooleanObject, DecodedStreamObject, ContentStream, RectangleObject
if int(__version__.split('.')[0]) < 5: raise ValueError('pypdf 5 or newer is required')
source, target, config, report_path = sys.argv[1:]
s = json.load(open(config))
r = PdfReader(source, strict=True)
if r.is_encrypted or not 0 < len(r.pages) <= 2000: raise ValueError('PDF page limit')
w = PdfWriter()
w.clone_document_from_reader(r)
for key in ['/OpenAction', '/AA', '/Names', '/AcroForm']:
    w._root_object.pop(key, None)
matched = [0] * len(s['inks'])
seen = set()
operations = 0
def num(x): return FloatObject(float(x))
def array(xs): return ArrayObject([num(x) for x in xs])
def rewrite(obj, resources, depth=0):
    global operations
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
                        sample = [int(ink['sourceRgb'][j:j+2],16)/255 for j in [1,3,5]]
                        if max(abs(a-b) for a,b in zip(rgb,sample)) <= 0.00002:
                            matched[i] += 1
                            selected[ch] = bool(ink['overprint'])
                            if ink['kind'] == 'spot': replacement = [([spot_names[i]], b'CS' if stroke else b'cs'), ([num(1)], b'SCN' if stroke else b'scn')]
                            else: replacement = [(array([x/100 for x in ink['cmyk']]), b'K' if stroke else b'k')]
                            break
                    if replacement is None and s['preserveBlack'] and max(abs(x) for x in rgb) < 0.000001:
                        replacement = [([num(0)], b'G' if stroke else b'g')]
                    if replacement is None and min(rgb) >= 0.999999: selected[ch] = False # white must knock out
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
    if s['cropMarks']:
        pad = 18
        page.mediabox = RectangleObject([box[0]-pad,box[1]-pad,box[2]+pad,box[3]+pad])
        page.cropbox = page.mediabox
        colors=page['/Resources']['/ColorSpace']
        reg=NameObject('/OMIRegistration')
        while reg in colors: reg=NameObject(str(reg)+'X')
        function=DictionaryObject({NameObject('/FunctionType'):NumberObject(2),NameObject('/Domain'):array([0,1]),NameObject('/C0'):array([0,0,0,0]),NameObject('/C1'):array([1,1,1,1]),NameObject('/N'):NumberObject(1)})
        colors[reg]=ArrayObject([NameObject('/Separation'),NameObject('/All'),NameObject('/DeviceCMYK'),w._add_object(function)])
        marks = ['q '+str(reg)+' CS 1 SCN 0.25 w']
        for x in [trim[0],trim[2]]:
            marks.extend([f'{x} {box[1]-3} m {x} {box[1]-15} l S', f'{x} {box[3]+3} m {x} {box[3]+15} l S'])
        for y in [trim[1],trim[3]]:
            marks.extend([f'{box[0]-3} {y} m {box[0]-15} {y} l S', f'{box[2]+3} {y} m {box[2]+15} {y} l S'])
        marks.append('Q')
        extra = DecodedStreamObject(); extra.set_data(('\n'.join(marks)).encode('ascii'))
        old = page.get_contents()
        combined = DecodedStreamObject(); combined.set_data((old.get_data() if old is not None else b'') + b'\n' + extra.get_data())
        page.replace_contents(combined)
with open(target, 'wb') as f: w.write(f)
json.dump({'matchedVectorColors': matched, 'pageCount':len(w.pages),'sourceTitle':str((r.metadata or {}).get('/Title','OMI press publication'))[:500]}, open(report_path,'w'))
`;

export const INSPECT_PRESS_PDF = String.raw`
import sys, json, hashlib, math, xml.etree.ElementTree as ET
from pypdf import PdfReader, __version__
pdf, target, config = sys.argv[1:]
s = json.load(open(config)); r = PdfReader(pdf, strict=True)
if r.is_encrypted or not 0 < len(r.pages) <= 2000: raise ValueError('PDF envelope')
root = r.trailer['/Root']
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
fonts = set(); spots = set(); visited = set(); images=[]; overprints=0; registration=False
def resources_check(res, depth=0):
    global overprints, registration
    if depth>16: raise ValueError('Resource depth')
    res = res.get_object()
    if id(res) in visited: return
    visited.add(id(res))
    for state in res.get('/ExtGState',{}).get_object().values() if '/ExtGState' in res else []:
        state=state.get_object()
        if s['standard']=='pdfx-1a' and (any(float(state.get(k,1))!=1 for k in ['/CA','/ca']) or state.get('/SMask','/None')!='/None' or state.get('/BM','/Normal') not in ['/Normal','/Compatible']): raise ValueError('Transparency remains in PDF/X-1a')
        if any(bool(state[k].value) for k in ['/OP','/op'] if k in state): overprints+=1
    for f in res.get('/Font',{}).get_object().values() if '/Font' in res else []:
        f=f.get_object()
        for font in f.get('/DescendantFonts',[f]):
            font=font.get_object(); d=font.get('/FontDescriptor')
            if not d or not any(k in d.get_object() for k in ['/FontFile','/FontFile2','/FontFile3']): raise ValueError('Unembedded font')
            fonts.add(str(font.get('/BaseFont','unknown')))
    for c in res.get('/ColorSpace',{}).get_object().values() if '/ColorSpace' in res else []:
        c=c.get_object()
        if isinstance(c,list) and c and c[0]=='/Separation':
            if c[1]=='/All': registration=True
            else: spots.add(str(c[1])[1:])
    for x in res.get('/XObject',{}).get_object().values() if '/XObject' in res else []:
        x=x.get_object()
        if x.get('/Subtype')=='/Form' and '/Resources' in x: resources_check(x['/Resources'],depth+1)
        mask=x.get('/ImageMask'); is_mask=bool(mask.value) if hasattr(mask,'value') else bool(mask)
        if x.get('/Subtype')=='/Image' and not is_mask:
            color=x.get('/ColorSpace'); color=color.get_object() if color is not None else None
            if isinstance(color,list) and color[0]=='/Indexed': color=color[1].get_object()
            if isinstance(color,list) and color[0]=='/ICCBased':
                n=int(color[1].get_object().get('/N',0))
                if n not in [1,4]: raise ValueError('RGB image remains after CMYK conversion')
                images.append('ICCBased-'+str(n))
            elif color in ['/DeviceGray','/DeviceCMYK']: images.append(str(color))
            else: raise ValueError('Unsupported output image space')
pages=[]
for page in r.pages:
    if page.get('/Annots') or page.get('/AA'): raise ValueError('Annotations')
    if '/TrimBox' not in page or '/BleedBox' not in page or '/ArtBox' in page: raise ValueError('Missing page boxes: '+str(list(page.keys())))
    m,b,t = [[float(x) for x in box] for box in [page.mediabox,page.bleedbox,page.trimbox]]
    if not all(math.isfinite(x) for x in m+b+t) or not (m[0]-.1<=b[0]<=t[0]<t[2]<=b[2]<=m[2]+.1 and m[1]-.1<=b[1]<=t[1]<t[3]<=b[3]<=m[3]+.1): raise ValueError('Invalid page boxes')
    pages.append({'trimMm':[round((t[2]-t[0])*25.4/72,3),round((t[3]-t[1])*25.4/72,3)],'bleedMm':round(min(t[0]-b[0],t[1]-b[1],b[2]-t[2],b[3]-t[3])*25.4/72,3)})
    resources_check(page.get('/Resources',{}))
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
a=PdfReader(source,strict=True); b=PdfReader(converted,strict=True)
if len(a.pages)!=len(b.pages): raise ValueError('Press page count changed')
w=PdfWriter(); w.clone_document_from_reader(b)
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
