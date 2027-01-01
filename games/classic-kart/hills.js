// Geometry follows the same distance samples as the road. Canvas fallbacks stay visible while the themed textures load.
(() => {
  'use strict';
  function surface(track,kind,texture,paint) {
    const image=new Image();
    image.onload=()=>{
      if(paint) paint(image);
      else { texture.dispose(); texture.image=image; }
      texture.wrapS=window.THREE.MirroredRepeatWrapping;
      if(kind==='floor'){
        texture.wrapT=texture.wrapS;
        texture.repeat.y=16*Math.round(track.length/16)/track.length;
      }
      texture.needsUpdate=true;
    };
    texture.addEventListener('dispose',()=>{image.onload=null;});
    image.src='./classic-kart/'+track.id+'-'+kind+(kind==='trees'?'.png':'.jpg');
  }

  function plantForest(track,d) {
    const {T,city,plain,put,panelTexture,along,range,rand}=d;
    // Two Blender renders share one atlas. Crossed cutouts keep their depth
    // from either side of a bend without a per-tree update or transparency sort.
    const needles=panelTexture(256,256,c=>{
      for(const x of [64,192]){
        c.fillStyle='#674835';c.fillRect(x-3,54,6,202);
        for(let j=0;j<7;j++){
          const w=45-j*5,y=226-j*27;
          c.fillStyle=['#1c5241','#2a6e51','#43845d'][Math.floor(j/3)];
          c.beginPath();c.moveTo(x-w,y);c.lineTo(x,y-60);c.lineTo(x+w,y);c.fill();
        }
      }
    });
    needles.alphaTest=.32;
    surface(track,'trees',needles.map);
    function conifer(index) {
      const pos=[],uv=[],faces=[];
      for(let i=0;i<3;i++){
        const a=i*Math.PI/3,x=.25*Math.cos(a),z=.25*Math.sin(a),k=i*4;
        pos.push(-x,0,-z,x,0,z,-x,1,-z,x,1,z);
        const u=index*.5;
        uv.push(u,0,u+.5,0,u,1,u+.5,1);
        faces.push(k,k+1,k+2,k+1,k+3,k+2);
      }
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
      g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      g.setIndex(faces);
      return g;
    }
    const trees=[conifer(0),conifer(1)],rock=new T.DodecahedronGeometry(1);
    const bank=new T.MeshLambertMaterial({vertexColors:true});
    const {length,height}=track;
    const inner=20.7,n=Math.ceil(length/1.8);
    for(const side of [-1,1]){
      const pos=[],colors=[],faces=[];
      function verge(s){
        // Pull the far edge inside the minimum bend radius (29.7 m)
        // before an inside turn, leaving room for two rows elsewhere.
        const p=track.sample(s-16),q=track.sample(s+16);
        const bend=side*(p.tx*q.tz-p.tz*q.tx);
        const extra=11.4*(1-Math.max(0,Math.min(1,bend/.32)));
        const a=2*Math.PI*s/length;
        const rise=4.2+1.35*Math.sin(17*a+side)+.75*Math.sin(41*a-side)+extra*.33;
        return {outer:28.6+extra,rise};
      }
      for(let i=0;i<=n;i++){
        const {outer,rise}=verge(length*i/n);
        const s=length*i/n,p=along(s,side*inner),q=along(s,side*outer),h=height(s);
        pos.push(p.x,h+2.7,p.z,q.x,h+rise,q.z,q.x,-1,q.z);
        const light=.92+.08*Math.sin(2*Math.PI*i*79/n);
        colors.push(.09,.17,.052,.19*light,.32*light,.1*light,.035,.085,.066);
        if(i<n)for(const k of [i*3,i*3+1]){
          if(side>0)faces.push(k,k+1,k+3,k+1,k+4,k+3);
          else faces.push(k,k+3,k+1,k+1,k+3,k+4);
        }
      }
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
      g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
      g.setIndex(faces);g.computeVertexNormals();
      city.add(new T.Mesh(g,bank));

      // Keep clumps apart on the shorter inside line. Leave occasional
      // clearings and stagger the canopy instead of planting a solid hedge.
      for(const rear of [false,true]){
        let previous=null;
        for(let s=range(3,7);s<length-3;s+=range(4.5,9)){
          const {outer,rise}=verge(s);
          if(rear && outer<37)continue;
          const a=2*Math.PI*s/length;
          const density=Math.sin(13*a+side)+.6*Math.sin(37*a-side);
          const offset=rear?range(32,36):range(23.2,27.7),p=along(s,side*offset);
          if(previous && Math.hypot(p.x-previous.x,p.z-previous.z)<4.4)continue;
          previous=p;
          const y=height(s)+2.7+(rise-2.7)*(offset-inner)/(outer-inner);
          if(!rear && (density<-.85 || rand()<.21)){
            const r=range(1.1,2.9);
            put(rock,plain,rand()<.5?'#69766a':'#616e72',p.x,y-.45,p.z,r,r*.83,r*1.22,range(0,6),range(-.4,.4));
            if(density<-.85)continue;
          }
          const size=(rear?range(17,31):range(12,23))+density*3,width=size*range(.86,1.18);
          const tint=rear?'#abcfc2':rand()<.5?'#fff9d6':'#c3e6dd';
          put(trees[rand()<.55?0:1],needles,tint,p.x,y-1,p.z,width,size,width,range(0,6));
        }
      }
    }
  }

  function decorate(track,d) {
    const {T,city,plain,unlit,put,box,boxGeo,plate,panelTexture,along,range,rand,ribbon}=d;
    const {length,height}=track, underground=track.id==='subway';
    // Both the roadside mascot and the floor arrows mark the same racing line.
    const poster=new T.TextureLoader().load('./classic-kart/'+track.id+'-boost.jpg');
    poster.colorSpace=T.SRGBColorSpace;
    const sign=new T.MeshBasicMaterial({map:poster});
    const arrows=panelTexture(256,512,c=>{
      c.fillStyle='#122339';c.fillRect(0,0,256,512);
      c.strokeStyle=underground?'#48fbff':'#79ff85';c.lineWidth=16;
      c.strokeRect(6,6,244,500);
      for(let i=0;i<3;i++){
        c.fillStyle=i===1?'#fffadd':'#ffcb15';
        const y=32+i*145;
        c.beginPath();c.moveTo(30,y+68);c.lineTo(128,y);c.lineTo(226,y+68);
        c.lineTo(226,y+132);c.lineTo(128,y+64);c.lineTo(30,y+132);c.fill();
      }
    });
    for(const {s,lane,half} of track.pads){
      const side=Math.sign(lane),p=along(s-12,side*16.8),yaw=Math.atan2(-p.tx,-p.tz);
      const y=height(s-12);
      box(p.x,y+3.7,p.z,.45,7.4,.45,'#213246',yaw);
      box(p.x,y+5.2,p.z,6.1,6.1,.35,'#ffcf30',yaw);
      put(plate,sign,'#fff',p.x-p.tx*.19,y+5.2,p.z-p.tz*.19,5.7,5.7,1,yaw);
      // Use road samples so the strip follows the gradient even at a crest.
      const pos=[],uv=[],index=[];
      for(let i=0;i<=12;i++){
        const at=s+i-6;
        for(const side of [-1,1]){
          const a=along(at,lane+side*half);
          pos.push(a.x,height(at)+.045,a.z);
          uv.push((side+1)/2,i/12);
        }
        const k=i*2;
        if(i<12)index.push(k,k+1,k+2,k+1,k+3,k+2);
      }
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
      g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      g.setIndex(index);
      city.add(new T.Mesh(g,arrows));
    }
    function wall(side,offset,bottom,top,material,repeat) {
      const positions=[],uv=[],indices=[],n=Math.ceil(length/1.8);
      for(let i=0;i<=n;i++){
        const s=length*i/n,p=along(s,side*offset),h=height(s);
        positions.push(p.x,h+bottom,p.z,p.x,h+top,p.z);
        const u=i/n*2*Math.round(length/(2*repeat));
        uv.push(u,0,u,1);
        const k=i*2;
        if(i<n)indices.push(k,k+1,k+2,k+1,k+3,k+2);
      }
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
      g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      g.setIndex(indices);g.computeVertexNormals();
      if(material.map)material.map.wrapS=T.RepeatWrapping;
      city.add(new T.Mesh(g,material));
    }

    if(!underground){
      const stone=panelTexture(1024,256,c=>{
        c.fillStyle='#273d39';c.fillRect(0,0,1024,256);
        for(let row=0;row<5;row++)for(let i=0;i<8;i++){
          const x=i*128-64*(row%2),y=row*51;
          const ink=['#55625d','#697168','#52615b','#737b6b'][Math.floor(rand()*4)];
          for(const a of [x,x+1024]){
            c.fillStyle=ink;c.beginPath();c.moveTo(a+9,y+2);c.lineTo(a+118,y+2);
            c.lineTo(a+126,y+12);c.lineTo(a+122,y+46);c.lineTo(a+7,y+49);
            c.lineTo(a+2,y+14);c.fill();
            c.fillStyle='#92a18a';c.fillRect(a+10,y+3,104,3);
            c.fillStyle='#394f45';c.fillRect(a+12,y+43,99,4);
          }
        }
        for(let i=0;i<840;i++){
          const x=rand()*1024,y=rand()**3*85,r=range(2,13);
          c.fillStyle=['#41613b','#698845','#90ae52'][i%3];
          c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
        }
      });
      surface(track,'wall',stone.map);
      const cliff=new T.MeshLambertMaterial({color:0x465d52,side:T.DoubleSide});
      for(const side of [-1,1]){
        wall(side,21,-80,.13,cliff,10);
        wall(side,20.7,0,3.6,stone,5.4);
      }
      plantForest(track,d);
      return;
    }

    const tile=panelTexture(512,512,c=>{
      c.fillStyle='#253142';c.fillRect(0,0,512,512);
      for(let j=0;j<32;j++)for(let i=0;i<16;i++){
        c.fillStyle=j===21||j===22?'#03bfae':j===23?'#ffb637':
          j<12?'#243853':j>27?'#415b73':rand()<.5?'#94b3c3':'#a7c2cc';
        c.fillRect(i*32,j*16,31,15);
        c.fillStyle='#ffffff35';c.fillRect(i*32,j*16,31,2);
      }
    });
    surface(track,'wall',tile.map);
    const roof=new T.MeshBasicMaterial({color:0x17243a,side:T.DoubleSide});
    ribbon(-21,21,16,roof);
    const strip=new T.MeshBasicMaterial({color:0x92fbff,side:T.DoubleSide});
    const yellow=new T.MeshBasicMaterial({color:0xffc646,side:T.DoubleSide});
    const train=panelTexture(1024,256,c=>{
      c.fillStyle='#e1e5e2';c.fillRect(0,0,1024,256);
      c.fillStyle='#077e89';c.fillRect(0,173,1024,36);
      c.fillStyle='#152641';c.fillRect(0,231,1024,25);
      for(let i=0;i<8;i++){
        const x=128*i;
        if(i%4===0){
          c.fillStyle='#5d7589';c.fillRect(x+2,9,124,219);
          c.fillStyle='#202f45';c.fillRect(x+62,9,4,219);
        }
        for(let k=0;k<(i%4===0?2:1);k++){
          const a=x+8+k*63,w=i%4===0?48:112;
          c.fillStyle='#152440';c.fillRect(a,36,w,107);
          c.fillStyle='#436782';c.fillRect(a+5,41,w-10,97);
          c.fillStyle='#b4f7fc';c.fillRect(a+5,41,w-10,6);
          c.fillStyle='#83b5c8';c.fillRect(a+12,47,7,91);
        }
      }
    });
    const signs=['01   CENTRAL','02   RIVER','03   MARKET','04   TERMINAL'].map(label=>panelTexture(512,96,c=>{
      c.fillStyle='#0a1e36';c.fillRect(0,0,512,96);
      c.fillStyle='#00ccae';c.fillRect(0,0,101,96);
      c.fillStyle='#fff';c.font='bold 47px Arial';c.fillText(label,20,64,475);
    }));
    for(const side of [-1,1]){
      wall(side,20.9,-.5,16,tile,16);
      ribbon(side*14.65,side*15.1,.16,yellow);
      ribbon(side*8,side*8.4,15.89,strip);
      for(let s=0;s<length;s+=18){
        const p=along(s,side*19.6),yaw=Math.atan2(p.tx,p.tz),y=height(s);
        box(p.x,y+8,p.z,1.1,16,1.2,'#334a63',yaw);
        put(boxGeo,unlit,'#a5fff7',p.x,y+6.8,p.z,1.16,.35,1.26,yaw);
        const beam=along(s,side*9.9);
        box(beam.x,y+14.9,beam.z,20,1,.7,'#324762',yaw);
      }
      // Trains and platform signs only occupy the level sections alongside quiz gates.
      track.gates.forEach((s,i)=>{
        const p=along(s,side*18.5),y=height(s),yaw=Math.atan2(p.tx,p.tz)+side*Math.PI/2;
        put(plate,signs[i],'#ffffff',p.x,y+8.7,p.z,11,2.1,1,yaw);
        if(side===(i%2?1:-1)){
          const a=along(s-9,side*18.7);
          box(a.x,y+2.7,a.z,58,5.2,2,'#b7c9cf',yaw);
          const face=along(s-9,side*17.65);
          for(let j=-1;j<=1;j++)
            put(plate,train,'#ffffff',face.x+j*19.2*p.tx,y+2.7,face.z+j*19.2*p.tz,19.2,5.2,1,yaw);
        }
      });
    }
  }
  window.ClassicHills={decorate,surface};
})();
