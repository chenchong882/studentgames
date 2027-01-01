// Circuit layouts are measured in metres. All renderers and cars share these
// sampled centre lines, road widths and quiz gate positions.
(() => {
  'use strict';
  const halfWidth = 13.5;
  const gridLanes = [-11.2,-8,-4.8,-1.6,1.6,4.8,8,11.2];
  function createTrack(id, name, english, layout) {
    const path = [{ x: 0, z: 0, s: 0 }];
    let length = 0;
    const gates = [], bends = [];
    let straightStart = 0;
    const last = () => path[path.length - 1];
    function point(x, z, arc) {
      const previous = last();
      length += arc ? arc.span : Math.hypot(x - previous.x, z - previous.z);
      path.push({ x, z, s: length, arc });
    }
    function straight(x, z) {
      straightStart = length;
      const a = last();
      const steps = Math.ceil(Math.hypot(x - a.x, z - a.z) / 2.5);
      for (let j = 1; j <= steps; j++) point(a.x + (x - a.x) * j / steps, a.z + (z - a.z) * j / steps);
    }
    function curve(bx, bz, cx, cz, x, z) {
      const a = last();
      const upper = Math.hypot(bx-a.x,bz-a.z) + Math.hypot(cx-bx,cz-bz) + Math.hypot(x-cx,z-cz);
      const steps = Math.ceil(upper / 2);
      for (let j = 1; j <= steps; j++) {
        const t = j / steps, u = 1 - t;
        point(u*u*u*a.x + 3*u*u*t*bx + 3*u*t*t*cx + t*t*t*x,
              u*u*u*a.z + 3*u*u*t*bz + 3*u*t*t*cz + t*t*t*z);
      }
    }
    function quizStraight(x,z,gateOffset) {
      gates.push(length + gateOffset);
      straight(x,z);
    }
    function warn(turn) {
      bends.push({entry:length, approach:length-straightStart, direction:Math.sign(turn)});
    }
    const landmarks = layout({point, straight, curve, quizStraight, warn, distance:() => length, gates}) || {};
    const wrap = s => (s % length + length) % length;

    function segmentIndex(s) {
      let low = 0, high = path.length - 1;
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (path[middle].s <= s) low = middle;
        else high = middle;
      }
      return low;
    }
    function sampleSegment(i,offset) {
      const a = path[i], b = path[i+1], arc = b.arc;
      if (arc) {
        const angle = arc.startAngle + offset*arc.curvature;
        const rx = Math.cos(angle), rz = Math.sin(angle), side = Math.sign(arc.curvature);
        return {x:arc.cx+arc.r*rx, z:arc.cz+arc.r*rz, tx:-side*rz, tz:side*rx};
      }
      const span = b.s-a.s, tx = (b.x-a.x)/span, tz = (b.z-a.z)/span;
      return {x:a.x+tx*offset, z:a.z+tz*offset, tx, tz};
    }
    function sample(distance) {
      const s = wrap(distance), i = segmentIndex(s);
      return sampleSegment(i,s-path[i].s);
    }
    function project(x,z,hintDistance) {
      let best = Infinity, bestIndex = 0, bestT = 0;
      const count = path.length-1;
      function check(i) {
        const a = path[i], b = path[i+1], dx=b.x-a.x, dz=b.z-a.z, arc=b.arc;
        let t = ((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz), d2;
        if (arc) {
          // Project onto the circle between its two radii. Rounded shoulders
          // and vehicles keep the same station even at the joins of short arcs.
          const rx=x-arc.cx, rz=z-arc.cz, ax=a.x-arc.cx, az=a.z-arc.cz;
          const side=Math.sign(arc.curvature), fromStart=ax*rz-az*rx, toEnd=rx*(b.z-arc.cz)-rz*(b.x-arc.cx);
          if (side*fromStart>=0 && side*toEnd>=0) {
            t=Math.atan2(fromStart,ax*rx+az*rz)/(arc.curvature*arc.span);
            d2=(Math.hypot(rx,rz)-arc.r)**2;
          } else {
            t=t<.5 ? 0 : 1;
          }
        }
        t=Math.min(1,Math.max(0,t));
        if (d2===undefined) {
          const ex=x-(a.x+t*dx), ez=z-(a.z+t*dz);
          d2=ex*ex+ez*ez;
        }
        if (d2 < best) { best = d2; bestIndex = i; bestT = t; }
      }
      let scanAll = !Number.isFinite(hintDistance);
      if (!scanAll) {
        const near = segmentIndex(wrap(hintDistance));
        for (let j=-16; j<=16; j++) check((near+j+count)%count);
        // The closest endpoint at the edge of a hint window may still be far
        // along this straight. Retry globally after a reset or a large jump.
        scanAll = (bestIndex===(near-16+count)%count && bestT===0) ||
          (bestIndex===(near+16)%count && bestT===1);
      }
      const searchMargin=halfWidth+7;
      if(scanAll || best>searchMargin**2)
        for(let i=0;i<count;i++)check(i);
      const a=path[bestIndex], offset=bestT*(path[bestIndex+1].s-a.s);
      const p=sampleSegment(bestIndex,offset);
      return {s:wrap(a.s+offset),lateral:-(x-p.x)*p.tz+(z-p.z)*p.tx, ...p};
    }
    const warnings = [];
    const portals = [0,...gates];
    for (const {entry,approach,direction} of bends) {
      // Put the board on this bend's own approach, clear of the start gantry
      // and quiz portals. Short linking straights get a later warning.
      const furthest = Math.min(85, approach-4), nearest = Math.min(14, furthest);
      const preferred = Math.min(65, approach*.72);
      const leads = [];
      for (let lead=nearest; lead<=furthest && lead>0; lead+=2) leads.push(lead);
      leads.sort((a,b)=>Math.abs(a-preferred)-Math.abs(b-preferred));
      for (const lead of leads) {
        const s=entry-lead;
        if (portals.some(g=>Math.min(wrap(s-g),wrap(g-s))<20)) continue;
        const p=sample(s), offset=-direction*(halfWidth+4);
        const x=p.x-p.tz*offset, z=p.z+p.tx*offset, nearestRoad=project(x,z);
        if (Math.min(wrap(nearestRoad.s-s),wrap(s-nearestRoad.s))>4) continue;
        warnings.push({s,x,z,tx:p.tx,tz:p.tz,direction});
        break;
      }
    }
    return {id,name,english,length,halfWidth,gates,sample,project,gridLanes,landmarks,warnings};
  }

  function sunport({straight, curve, quizStraight, warn}) {
    // Extend the waterfront straights while keeping each bend's original shape.
    quizStraight(0,-628,205);
    warn(1);
    curve(0,-667,31,-698,70,-698);
    quizStraight(652,-698,300);
    warn(1);
    curve(692,-698,724,-666,724,-626);
    quizStraight(724,61,435);
    curve(724,116,792,120,792,191); // offset S through the gardens
    straight(792,307);
    warn(1);
    curve(792,326.4,776.4,342,757,342);
    curve(737.6,342,722,326.4,722,307); // 35 m radius quay hairpin
    straight(722,229);
    warn(-1);
    curve(722,200,698,176,669,176);
    quizStraight(48,176,184);
    warn(1);
    curve(21.5,176,0,154.5,0,128);
    straight(0,0);
  }

  // Each vertex specifies the intersection of two tangents and the bend radius.
  // Replace the corner with a circular arc tangent to both legs. Measure gate
  // and landmark stations on the completed road to keep art and timing aligned.
  function roundedCircuit(vertices, gateStations, landmarkStations) {
    // Give each approach more room while keeping the smaller radii driftable.
    const expanded = vertices.map(([x,z,r])=>[x*1.5,z*1.5,r*1.1]);
    const corners = expanded.map(([x,z,r], i) => {
      const [px,pz] = expanded[(i+expanded.length-1)%expanded.length];
      const [nx,nz] = expanded[(i+1)%expanded.length];
      const incoming = Math.hypot(x-px,z-pz), outgoing = Math.hypot(nx-x,nz-z);
      const ux = (x-px)/incoming, uz = (z-pz)/incoming;
      const vx = (nx-x)/outgoing, vz = (nz-z)/outgoing;
      const turn = Math.atan2(ux*vz-uz*vx, ux*vx+uz*vz);
      const trim = r*Math.tan(Math.abs(turn)/2);
      const entryX = x-ux*trim, entryZ = z-uz*trim;
      const side = Math.sign(turn);
      return {entryX, entryZ, r, turn,
        cx:entryX-uz*r*side, cz:entryZ+ux*r*side,
        startAngle:Math.atan2(-ux*side,uz*side)};
    });
    return ({point, straight, distance, gates, warn}) => {
      const sections = [];
      for (let i=0; i<corners.length; i++) {
        const c = corners[i], next = corners[(i+1)%corners.length], bendStart = distance();
        const degrees=Math.abs(c.turn)*180/Math.PI;
        if(c.r<=106 && degrees>=(c.r<=61?50:58)) warn(c.turn);
        const count = Math.ceil(c.r*Math.abs(c.turn)/1.8);
        for (let j=1; j<=count; j++) {
          const a = c.startAngle+c.turn*j/count;
          const arc = {cx:c.cx,cz:c.cz,r:c.r,curvature:Math.sign(c.turn)/c.r,
            startAngle:c.startAngle+c.turn*(j-1)/count,span:c.r*Math.abs(c.turn)/count};
          point(c.cx+c.r*Math.cos(a),c.cz+c.r*Math.sin(a),arc);
        }
        const legStart = distance();
        straight(next.entryX,next.entryZ);
        sections.push({bendStart,legStart,end:distance()});
      }
      function alongLeg(i,fraction) {
        const section = sections[i];
        return section.legStart + fraction*(section.end-section.legStart);
      }
      for (const [i,fraction] of gateStations) {
        const {legStart,end}=sections[i];
        // Leave time both to unwind the drift and to line up for the next turn.
        // On a short straight the portal goes exactly halfway between the bends.
        const margin=Math.min(65,(end-legStart)/2);
        gates.push(Math.max(legStart+margin,Math.min(end-margin,alongLeg(i,fraction))));
      }
      const landmarks = {};
      for (const [name,station] of Object.entries(landmarkStations)) {
        if (station.leg !== undefined) {
          landmarks[name] = alongLeg(station.leg,station.at);
        } else {
          const section = sections[station.bend];
          landmarks[name] = section.bendStart + station.at*(section.legStart-section.bendStart);
        }
      }
      return landmarks;
    };
  }

  // Two sweeping switchbacks fold three diagonals across opposite faces of the canyon.
  const dunes = roundedCircuit([
    [0,0,0], [0,-65,55], [-108,-187,60], [-330,-275,50],
    [-428,-271,35], [-448,-182,35], [-218,-28,56], [-127,60,40],
    [-173,143,35], [-333,92,56], [-489,-27,36], [-570,-40,42],
    [-586,78,50], [-443,223,57], [-217,331,61], [-58,292,55],
    [0,166,68]
  ], [[2,.19],[5,.675],[9,.46],[13,.48]],
  {arch:{leg:1,at:.33}, canyonEntry:{bend:7,at:.53}});

  // A stepped market district, two back-to-back left turns around the station, then a finishing boulevard.
  const metro = roundedCircuit([
    [0,0,0], [0,-276,54], [180,-276,39], [180,-434,36],
    [416,-434,44], [416,-314,38], [564,-314,46], [564,-97,49],
    [300,-97,37], [300,37,36], [444,37,38], [444,227,60],
    [0,227,63]
  ], [[0,.54],[3,.53],[7,.35],[11,.30]],
  {station:{leg:4,at:.45}, plaza:{bend:10,at:.52}});

  // Three lobes around the playroom: a book alcove, the drum carousel and two opposing turns through the toy chests.
  const giant = roundedCircuit([
    [0,0,0], [0,-84,52], [-182,-84,42], [-182,-372,71],
    [64,-372,61], [64,-238,47], [173,-141,35], [335,-232,55],
    [487,-139,78], [446,53,71], [255,91,59], [164,32,37],
    [85,71,33], [116,249,59], [-92,352,68], [-207,247,53],
    [-144,109,48], [0,109,41]
  ], [[2,.36],[6,.35],[9,.36],[13,.36]],
  {drum:{bend:9,at:.48}, desk:{leg:15,at:.62}});

  // Two broad bays meet at a narrow waist. Enter the first bay to the right,
  // cut back through the neck and sweep around a longer second headland.
  const beach = roundedCircuit([
    [0,0,0], [0,-67,52], [224,-201,79], [205,-412,92],
    [-125,-466,96], [-209,-276,87], [-182,-152,73], [-121,-64,71],
    [-112,13,67], [-213,73,62], [-390,87,92], [-500,210,107],
    [-482,362,99], [-334,467,111], [-103,443,93], [-14,319,87],
    [-62,205,66], [-58,137,53], [0,84,54]
  ], [[1,.24],[3,.54],[9,.35],[13,.39]],
  {cape:{bend:11,at:.57}, lagoon:{leg:6,at:.43}});

  // Alternating city blocks demand quick steering reversals between quiz straights.
  const weave = roundedCircuit([
    [0,0,0], [0,-250,44], [96,-250,33], [96,-344,34],
    [196,-344,32], [196,-437,35], [466,-437,42], [466,-338,32],
    [335,-338,34], [335,-248,31], [515,-248,36], [515,45,43],
    [410,45,32], [410,145,34], [308,145,33], [308,235,35],
    [0,235,50]
  ], [[0,.51],[5,.49],[10,.51],[15,.48]],
  {station:{leg:5,at:.84}, plaza:{bend:11,at:.5}});

  // Three close switchbacks. Keep gates on the long approaches, clear of each apex.
  const switchbacks = roundedCircuit([
    [0,0,0], [0,-325,36], [64,-325,36], [64,-72,31],
    [119,-72,31], [119,-385,35], [180,-385,35], [180,-164,32],
    [240,-164,32], [240,-310,38], [410,-310,44], [410,165,38],
    [345,165,38], [345,-45,32], [282,-45,32], [282,232,43],
    [0,232,47]
  ], [[0,.5],[4,.47],[10,.54],[15,.44]],
  {arch:{leg:10,at:.23}, canyonEntry:{bend:1,at:.55}});

  // Elevation keys sit at the timing line and quiz gates. Flat approaches
  // give drivers a clear sight line and keep the full gate markings level.
  function mountain(id,name,english,vertices,stations,heights) {
    // Reserve long exits without quizzes. Alternate sides to reward line choice.
    const legs=id==='forest' ? [2,4,7,9,12,14,18] : [7,9,13,16,18,22];
    const markers={};
    legs.forEach(leg=>{markers[leg]={leg,at:.32};});
    const road=createTrack(id,name,english,roundedCircuit(vertices,stations,markers));
    const pads=legs.map((leg,i)=>({s:road.landmarks[leg],lane:i%2 ? 8 : -8,half:3.25}));
    const keys=[0,...road.gates,road.length];
    // Keep 42 m flat after each gate and 68 m flat before the next one.
    const slopes=keys.slice(1).map((end,i)=>{
      const start=keys[i]+42, span=end-68-start;
      if(span<=0) throw new Error(id+' 道路太短，無法銜接坡道 '+(i+1));
      return {start,span};
    });
    function height(s) {
      s=(s%road.length+road.length)%road.length;
      let i=0;
      while(s>keys[i+1]) i++;
      const {start,span}=slopes[i];
      const t=Math.max(0,Math.min(1,(s-start)/span));
      return heights[i]+(heights[i+1]-heights[i])*(.5-.5*Math.cos(Math.PI*t));
    }
    function grade(p) {
      // Inner wheels travel less distance than the centre line in a hairpin.
      const a=road.sample(p.s-1), b=road.sample(p.s+1);
      const span=Math.hypot(b.x-a.x-(b.tz-a.tz)*p.lateral,b.z-a.z+(b.tx-a.tx)*p.lateral);
      return (height(p.s+1)-height(p.s-1))/Math.max(1,span);
    }
    return {...road,level:'極限',height,grade,pads};
  }
  const forest=mountain('forest','雲杉山脊','Spruce Summit',[
    [0,0,0],[0,-315,32],[62,-315,29],[62,-145,28],[120,-145,28],
    [120,-390,34],[373,-390,30],[373,-325,28],[222,-325,27],
    [222,-262,28],[446,-262,33],[446,62,31],[382,62,28],
    [382,-98,27],[317,-98,28],[317,158,30],[241,158,27],
    [241,65,28],[170,65,28],[170,245,32],[0,245,36]
  ],[[0,.57],[5,.5],[10,.53],[19,.49]],[0,14,76,6,40,0]);
  const subway=mountain('subway','深層轉乘站','Midnight Express',[
    [0,0,0],[0,-266,30],[-80,-266,28],[-80,-351,27],
    [12,-351,26],[12,-432,29],[292,-432,30],[292,-368,26],
    [113,-368,26],[113,-303,27],[369,-303,29],[369,-225,26],
    [290,-225,26],[290,-152,27],[456,-152,29],[456,172,28],
    [394,172,26],[394,18,26],[330,18,27],[330,253,31],
    [95,253,29],[95,157,27],[0,157,29]
  ],[[0,.6],[5,.5],[14,.48],[19,.47]],[0,-12,-69,-4,-53,0]);

  const tracks = [
    createTrack('sunport','晴港市街','Sunport Circuit',sunport),
    createTrack('dunes','赤砂峽谷','Saffron Dunes',dunes),
    createTrack('metro','霓虹夜城','Neon City',metro),
    createTrack('giant','巨人玩具屋',"Giant's Playroom",giant),
    createTrack('beach','珊瑚海灘','Coral Beach',beach),
    {...createTrack('weave','霓虹連環彎','Neon Slalom',weave),theme:'metro',level:'進階'},
    {...createTrack('switchbacks','赤砂髮夾彎','Desert Switchbacks',switchbacks),theme:'dunes',level:'高手'},
    forest, subway
  ];
  window.ClassicCourses = {tracks};
})();
