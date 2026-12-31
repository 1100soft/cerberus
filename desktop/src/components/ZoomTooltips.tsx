import { useEffect } from 'react';

/** UI zoom is stored on the root element's inline style. Each overlay owns its observer lifetime. */
export function observeDocumentStyle(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  return () => observer.disconnect();
}

/** Browser chrome tooltips ignore the application's CSS zoom. */
export function useZoomTooltips(){
  useEffect(()=>{
    const popup=document.createElement('div');popup.className='zoom-tooltip';popup.setAttribute('role','tooltip');popup.hidden=true;document.body.append(popup);
    let owner:HTMLElement|null=null;
    let frame=0;
    let pointer:{clientX:number;clientY:number}|undefined;
    let bounds:{width:number;height:number;zoom:number}|undefined;
    const schedulePosition=(position?:{clientX:number;clientY:number})=>{
      if(position)pointer=position;
      if(frame||!pointer)return;
      frame=requestAnimationFrame(()=>{
        frame=0;
        if(!owner||!pointer)return;
        if(!bounds){
          const zoom=Number(getComputedStyle(document.body).zoom)||1;
          bounds={width:popup.offsetWidth*zoom,height:popup.offsetHeight*zoom,zoom};
        }
        const {width,height,zoom}=bounds;
        popup.style.left=`${Math.max(8,Math.min(pointer.clientX+12,window.innerWidth-width-8))/zoom}px`;
        popup.style.top=`${Math.max(8,Math.min(pointer.clientY+16,window.innerHeight-height-8))/zoom}px`;
      });
    };
    const hide=()=>{cancelAnimationFrame(frame);frame=0;pointer=undefined;bounds=undefined;observer.disconnect();if(owner){owner.setAttribute('title',owner.dataset.zoomTitle||'');delete owner.dataset.zoomTitle;owner=null;}popup.hidden=true;};
    const observer=new MutationObserver(()=>{
      if(!owner)return;
      const title=owner.getAttribute('title');if(title===null)return;
      owner.dataset.zoomTitle=title;owner.removeAttribute('title');popup.textContent=title;popup.hidden=!title;bounds=undefined;schedulePosition();
    });
    const show=(target:EventTarget|null,event?:MouseEvent)=>{
      const element=target instanceof Element?target.closest<HTMLElement>('[title], [data-zoom-title]'):null;
      if(element===owner){if(event)schedulePosition(event);return;}
      hide();if(!element)return;
      const title=element.getAttribute('title')||element.dataset.zoomTitle;if(!title)return;
      owner=element;element.dataset.zoomTitle=title;element.removeAttribute('title');popup.textContent=title;popup.hidden=false;observer.observe(element,{attributes:true,attributeFilter:['title']});
      if(event)schedulePosition(event);
      else{const rect=element.getBoundingClientRect();schedulePosition({clientX:rect.left,clientY:rect.bottom});}
    };
    const move=(event:MouseEvent)=>show(event.target,event);
    const focus=(event:FocusEvent)=>show(event.target);
    const viewportChanged=()=>{bounds=undefined;schedulePosition();};
    const stopObservingZoom=observeDocumentStyle(viewportChanged);
    document.addEventListener('mousemove',move,true);document.addEventListener('focusin',focus,true);
    document.addEventListener('pointerdown',hide,true);document.addEventListener('scroll',hide,true);
    window.addEventListener('resize',viewportChanged);
    return()=>{hide();stopObservingZoom();popup.remove();window.removeEventListener('resize',viewportChanged);document.removeEventListener('mousemove',move,true);document.removeEventListener('focusin',focus,true);document.removeEventListener('pointerdown',hide,true);document.removeEventListener('scroll',hide,true);};
  },[]);
  return null;
}
