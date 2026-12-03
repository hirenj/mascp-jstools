
import GatorComponent from './GatorComponent';
import JSandbox from '../jsandbox';
import MASCP from './MASCP';

import {CondensedIupac, Sugar, Monosaccharide, SugarAwareLayoutFishEye, SVGRenderer} from 'glycan.js';

const Iupac = CondensedIupac.IO;

const IupacSugar = Iupac(Sugar);


const SANDBOXES = new Map();

let retrieve_renderer = function() {
  let renderer_url = this.getAttribute('src');
  return fetch(renderer_url)
  .then( dat => dat.text() );
};

function WrapHTML() { return Reflect.construct(HTMLElement, [], Object.getPrototypeOf(this).constructor); }
Object.setPrototypeOf(WrapHTML.prototype, HTMLElement.prototype);
Object.setPrototypeOf(WrapHTML, HTMLElement);

let get_renderer_sequence = (renderer,accession) => {
  return new Promise( resolve => {
  (function() {
    var obj = ({ "gotResult" : function() {
      resolve(renderer.sequence);
    }, "acc" : accession });
    renderer.trigger('readerRegistered',[obj]);
    obj.gotResult();
  })();
  });
};

// Draws the icon for one glycan structure into the viewer's defs, once per
// viewer canvas. Its id is '#sugarrendered_' + the sequence exactly as given -
// the same string a renderer script puts in a marker's content (see GLYCANS
// in ccg-shared-elements's msdata.packed.renderer.js). Not lowercased: the
// sequence has to be in glycan.js's capitalisation to parse into the right
// residues anyway ("glcnac" is an unknown residue, not GlcNAc).
//
// Returns a promise that settles once the icon has its final viewBox and
// anchors, so callers can wait before drawing markers that size themselves
// from it (getIconSize in SVGCanvas.js).
let ensure_sugar_icon = (renderer,sequence) => {
  const icon_prefix = 'sugarrendered';
  let existing = renderer._container_canvas.getElementById(`${icon_prefix}_`+sequence);
  if ( existing ) {
    return existing._icon_ready || Promise.resolve();
  }
  let defs_block = renderer._container_canvas.getElementById('defs_sugar');
  SugarAwareLayoutFishEye.LINKS = false;
  let sugar_renderer = new SVGRenderer(defs_block,SugarAwareLayoutFishEye);
  let sug = new IupacSugar();
  sug.sequence = sequence;
  sugar_renderer.element.canvas.setAttribute('id',`${icon_prefix}_`+sequence);
  sugar_renderer.addSugar(sug);
  sugar_renderer.icon_prefix = 'sugar';
  let ready = sugar_renderer.refresh().then( () => {
    let a_use = document.createElementNS('http://www.w3.org/2000/svg','use');
    a_use.setAttributeNS('http://www.w3.org/1999/xlink','href',`#${icon_prefix}_`+sequence);
    a_use.style.visibility = 'hidden';
    renderer._container_canvas.appendChild(a_use);
    sugar_renderer.element.canvas.getBBox = () => {
      return a_use.getBBox();
    };
    sugar_renderer.scaleToFit({ side: 0, top: 0 });
    a_use.parentNode.removeChild(a_use);
    sugar_renderer.element.canvas.setAttribute('preserveAspectRatio','xMidYMax meet');
    // Each icon keeps its own natural, tightly-fit viewBox here - it is no
    // longer stretched to match the biggest structure ever rendered anywhere
    // on the page. Callers normalise sizes locally instead (per stack, or
    // per group of sibling non-stacked markers) using this intrinsic size -
    // see getIconSize() in SVGCanvas.js and the group_max handling in
    // CondensedSequenceRenderer.js's renderObjects().

    // Record where the reducing end (the residue actually attached to the
    // peptide backbone) sits within this icon's own viewBox, as 0-1
    // fractions of its width/height. Branched/asymmetric structures have
    // their reducing end well off the geometric centre of the whole icon,
    // so callers need this to align that residue to the amino acid position
    // instead of centring the icon's bounding box on it.
    //
    // Note: getBBox() on the residue's rendered element would report its
    // bounding box *before* its own transform is applied (residues are
    // drawn at a fixed 0,0/1x1 and placed via a translate+scale transform -
    // see setIconPosition in SVGRenderer.js), which is useless here. The
    // renderer's own layoutFor()/global_layout instead gives the residue's
    // real, already-laid-out position, in the same coordinate space as the
    // icon's own getBBox()/viewBox.
    let root_layout = sugar_renderer.layoutFor(sug.root);
    if (root_layout) {
      let [vb_x,vb_y,vb_width,vb_height] = sugar_renderer.element.canvas.getAttribute('viewBox').split(' ').map(parseFloat);
      if (vb_width) {
        let anchor_x = ((root_layout.x + root_layout.width/2) - vb_x) / vb_width;
        sugar_renderer.element.canvas.setAttribute('data-anchor-x',anchor_x);
      }
      if (vb_height) {
        let anchor_y = ((root_layout.y + root_layout.height/2) - vb_y) / vb_height;
        sugar_renderer.element.canvas.setAttribute('data-anchor-y',anchor_y);
      }
    }
  });
  sugar_renderer.element.canvas._icon_ready = ready;
  return ready;
};

// Icons for every structure a renderer script declares (its GLYCANS), drawn
// before its markers are. One bad sequence is logged and skipped, not allowed
// to block the whole track - its markers show the "?" placeholder.
// Cost: one glycan.js layout per structure per viewer, the first time only;
// later renders find the icon already in the defs.
let prepare_icons = (renderer,glycans) => {
  if ( ! renderer._container_canvas ) {
    return Promise.resolve();
  }
  return Promise.all((glycans || []).map( sequence => {
    return Promise.resolve()
      .then( () => ensure_sugar_icon(renderer,sequence) )
      .catch( err => console.warn(`Could not draw icon for ${sequence}`, err) );
  }));
};

const uuidv4 = function() {
  return ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c =>
    (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)
  );
}


let set_basic_offset = (objects,basic_offset) => {
  objects.forEach(function(obj) {
    if (obj.options) {
      if (obj.options.offset) {
        obj.options.offset += basic_offset;
        return;
      }
      obj.options.offset = basic_offset;
    } else {
      obj.options = { "offset" : basic_offset };
    }
  });
};

let apply_rendering = function(renderer,default_track,objects) {
  if ( ! renderer._container_canvas) {
    return;
  }

  if ( Array.isArray(objects) ) {
    var temp_objects = {}
    temp_objects['DEFAULTACC'] = objects;
    objects = temp_objects;
  }

  this.visible_items = {};

  for (let acc of Object.keys(objects)) {
    let r = objects[acc];
    set_basic_offset(r,this.offset);

    if ( ! this.visible_items ) {
      this.visible_items = {};
    }
    
    let on_default_track = r.filter( item => ! item.track );
    let on_specific_track = r.filter( item => item.track );

    renderer.renderObjects(default_track,on_default_track);

    if ( ! this.visible_items[default_track]) {
      this.visible_items[default_track] = {};
    }
    r.filter( r => r.type === 'marker' ).forEach(item => {
      let target_track = item.track ? item.track : default_track;
      this.visible_items[target_track][item.aa] = this.visible_items[target_track][item.aa] || [];
      if (item.is_stack && Array.isArray(item.options.content)) {
        item.options.content.forEach( stack_item => {
          this.visible_items[target_track][item.aa].push(stack_item);
        });
      } else if (item.options.start && item.options.end) {
        let {start,end,content,count} = item.options;
        this.visible_items[target_track][item.aa].push({ start,end, content, count });
      } else {
        this.visible_items[target_track][item.aa].push(item.options.content);
      }
    });

    let items_by_track = {};

    on_specific_track.forEach( item => {
      items_by_track[item.track] = items_by_track[item.track] || [];
      items_by_track[item.track].push(item);
    });
    Object.keys(items_by_track).forEach(function(track) {
      if (MASCP.getLayer(track)) {
        MASCP.registerLayer(track,{},[renderer]);
        // We force a refresh of the track order
        // to pick up any layers that have been re-enabled
        renderer.trackOrder = renderer.trackOrder;
        renderer.renderObjects(track,items_by_track[track]);
      }
    });
    renderer.trigger('resultsRendered',[this]);
    renderer.refresh();
    let evObj = new Event('rendered', {bubbles: true, cancelable: true});
    this.dispatchEvent(evObj);
  }
};

// A native renderer function declares its structures as a `glycans`
// property on the function (same meaning as GLYCANS in a script file).
let do_native_rendering = async function(renderer,func,data,default_track) {
  let sequence = await this.getSequence(renderer);
  this.glycans = func.glycans || [];
  let objects = func(sequence,data,default_track);
  await prepare_icons(renderer,this.glycans);
  return apply_rendering.call(this,renderer,default_track,objects);
};

// A renderer script (fetched from `src`) is run in a JSandbox worker. Besides
// renderData, it can declare a top-level GLYCANS array: every glycan
// structure its markers can reference as '#sugarrendered_<sequence>'. It's
// read back here, exposed as this.glycans (ccg-summary-protviewer uses it),
// and each icon is drawn before the markers that use it.
let do_rendering = function(renderer,script,data,default_track) {
  if ( ! script ) {
    return;
  }
  if (typeof script === 'function') {
    return do_native_rendering.call(this,renderer,script,data,default_track);
  }
  const SANDBOX = SANDBOXES.get(script) || new JSandbox();
  SANDBOXES.set(script,SANDBOX);
  this.getSequence(renderer)
  .then( sequence => {
    SANDBOX.eval(script, () => {
      SANDBOX.eval({ 'data' : 'typeof GLYCANS === "undefined" ? [] : GLYCANS',
                  'onerror': message => { throw new Error(message) },
                  'callback' : glycans => {
        this.glycans = glycans || [];
        SANDBOX.eval({ 'data' : 'renderData(input.sequence,input.data,input.acc,input.track)',
                    'input' : { 'sequence' : sequence, 'data' : data, 'track' : default_track },
                    'onerror': message => { throw new Error(message) },
                    'callback' : objects => {
          prepare_icons(renderer,this.glycans)
            .then( () => apply_rendering.call(this,renderer,default_track,objects) );
        }
                   });
      }
                 });
    });
  });
};

class TrackRendererComponent extends WrapHTML {
  static get observedAttributes() {
    return ['track','renderer'];
  }

  constructor() {
    super();
    this._sequenceChangeCallback = () => {
      this.visible_items = {};
    }
  }

  get script() {
    return new Promise(resolve => {
      resolve(this._script);
    })
  }

  set script(script) {
    if (script.name !== 'renderData') {
      console.log('Function name should be renderData for script in TrackRendererComponent');
    }
    this._script = script;
  }

  get height() {
    if ( ! this.renderer )
      return;

    return this.renderer.getTrackHeight(MASCP.getLayer(this.track));
  }

  set height(height) {
    if ( ! this.renderer )
      return;

    this.renderer.setTrackHeight(MASCP.getLayer(this.track),height);
  }

  get offset() {
    return parseInt(this.getAttribute('offset') || 0);
  }

  set offset(offset) {
    this.setAttribute('offset',offset);
  }

  get data() {
    return this._data;
  }

  get track() {
    let trackname = this.getAttribute('track');
    if (trackname) {
      return trackname;
    }
    let child_track = this.querySelector(':scope > ccg-gatortrack');
    trackname = child_track ? child_track.name : null;
    return trackname;
  }

  get renderer() {
    if ( this._renderer ) {
      let component = this.ownerDocument.getElementById(this._renderer);
      if (component) {
        return component.renderer;
      }
    }
  }

  set data(data) {
    this._data = data;
    if ( ! data ) {
      console.log(`Setting data to null in track renderer, removing ${this.track}. Consider setting data to [] to clear only.`);
      this.renderer.removeTrack(MASCP.getLayer(this.track));
    } else if (data.length == 0) {
      this.renderer.clearTrack(MASCP.getLayer(this.track));
    }
    this.render(this.renderer,this._data,this.track);
  }

  async getSequence(renderer) {
    if (this.hasAttribute('accession')) {
      return get_renderer_sequence(renderer,this.getAttribute('accession'));
    }
    return get_renderer_sequence(renderer);
  }

  async render(renderer,data,track) {
    let script = await this.script;
    if (renderer) {
      renderer.bind('sequenceChange',this._sequenceChangeCallback);
    }
    do_rendering.call(this,renderer,script,data,track);
  }

  attributeChangedCallback(name) {
    if (name === 'renderer') {
      let last_renderer = this.renderer;
      if ( last_renderer ) {
        last_renderer.unbind('sequenceChange', this._sequenceChangeCallback );
      }
      this._renderer =  this.getAttribute('renderer');
    }
    if (this.renderer && this.data && name === 'track') {
      this.render(this.renderer,this._data,this.getAttribute('track'));
    }
  }

}

class TrackRendererScriptComponent extends TrackRendererComponent  {
  static get observedAttributes() {
    let super_attributes = super.observedAttributes;
    return super_attributes.concat(['src']);
  }

  connectedCallback() {
    this.retrieved_script = retrieve_renderer.call(this);
  }

  get script() {
    return this.retrieved_script;
  }

  set script(script) {
    console.log('Seting script not supported');
    return;
  }

  attributeChangedCallback(name) {
    super.attributeChangedCallback(name);

    if (name === 'src') {
      this.retrieved_script = retrieve_renderer.call(this);
    }
  }
}

customElements.define('ccg-trackrenderer',TrackRendererScriptComponent);

customElements.define('ccg-js-trackrenderer',TrackRendererComponent);


let create_track = function() {
  MASCP.registerLayer(this.name,{});
  MASCP.getLayer(this.name).fullname = this.fullname || this.name;
  MASCP.getLayer(this.name).scales.clear();
  for (let scale of this.scale) {
    MASCP.getLayer(this.name).scales.add(scale);
  }
};

const track_name_symbol = Symbol('track_name');

class TrackComponent extends WrapHTML  {
  static get observedAttributes() {
    return ['name','fullname','scale'];
  }

  constructor() {
    super();
  }

  connectedCallback() {
    create_track.call(this);
  }

  get name() {
    let track_name = this.getAttribute('name');
    if ( track_name ) {
      return track_name
    }
    if ( ! this[track_name_symbol] ) {
      this[track_name_symbol] = uuidv4();
    }
    track_name = this[track_name_symbol];
    return track_name;
  }

  set name(name) {
    return this.setAttribute('name',name);
  }

  get layer() {
    return MASCP.getLayer(this.name);
  }

  get fullname() {
    return this.getAttribute('fullname');
  }

  set fullname(name) {
    return this.setAttribute('fullname',name);
  }

  get scale() {
    return (this.getAttribute('scale') || '').split(',');
  }

  set scale(scale) {
    return this.setAttribute('scale',scale);
  }


  attributeChangedCallback(name) {
    create_track.call(this);
  }
}

customElements.define('ccg-gatortrack',TrackComponent);

export {TrackRendererComponent, TrackComponent};

export default TrackRendererScriptComponent;