import {useEffect} from 'react'

// Move the actual source image. Glisse samples its bounding rect to keep the
// refracted image aligned with the clear gaps between panels while scrolling.
export function useOptics(enabled,wall){
  useEffect(()=>{
    const back=document.querySelector('#rgWall')
    const reduce=matchMedia('(prefers-reduced-motion: reduce)')
    if(!enabled || !back) return
    const selector='#rgStats .stat-card,#sidebar,#rgPaper,.rg-sheet'
    let lit=null,frame=0,last=null
    function clear(){
      if(lit)lit.removeAttribute('data-lit')
      lit=null
    }
    function reset(){
      clear()
      cancelAnimationFrame(frame)
      frame=0
      back.style.removeProperty('transform')
    }
    function paint(){
      frame=0
      const {x,y,surface}=last
      if(!surface?.isConnected){clear();return}
      if(lit!==surface)clear()
      lit=surface
      const box=lit.getBoundingClientRect()
      lit.style.setProperty('--beam-x',(x-box.left).toFixed(1)+'px')
      lit.style.setProperty('--beam-y',(y-box.top).toFixed(1)+'px')
      if(!lit.hasAttribute("data-lit"))lit.dataset.lit=""
      if(!lit.closest('dialog')){
        const dx=(.5-x/innerWidth)*Math.min(54,innerWidth*.06)
        const dy=(.5-y/innerHeight)*Math.min(44,innerHeight*.06)
        back.style.transform='translate3d('+dx.toFixed(1)+'px,'+dy.toFixed(1)+'px,0) scale(1.075)'
      }
    }
    function follow(event){
      if(reduce.matches||!event.isPrimary)return
      const surface=event.target.closest?.(selector)
      last={x:event.clientX,y:event.clientY,surface}
      if(!frame)frame=requestAnimationFrame(paint)
    }
    function ripple(event){
      follow(event)
      if(reduce.matches || !event.isPrimary || event.button!==0)return
      const surface=event.target.closest?.('#rgStats .stat-card,#rgPaper')
      if(!surface)return
      // Kept below the readable layer and clipped to the panel, including at the corners.
      const bounds=surface.getBoundingClientRect()
      const shell=document.createElement('span')
      const pulse=document.createElement('span')
      shell.setAttribute('aria-hidden','true')
      shell.className='rg-wave'
      shell.appendChild(pulse)
      pulse.style.left=event.clientX-bounds.left+'px'
      pulse.style.top=event.clientY-bounds.top+'px'
      surface.appendChild(shell)
      const motion=pulse.animate([{transform:'scale(.06)',opacity:.1},{transform:'scale(.38)',opacity:.95,offset:.21},{transform:'scale(1)',opacity:0}],{duration:760,easing:'cubic-bezier(.15,.55,.3,1)'})
      motion.onfinish=motion.oncancel=()=>shell.remove()
    }
    const release=e=>{if(e.pointerType!=='mouse') reset()}
    const listeners=[[window,'pointermove',follow],[window,'pointerdown',ripple],[window,'pointerup',release],
      [window,'pointercancel',reset],[document.documentElement,'pointerleave',reset],[window,'blur',reset],
      [window,'scroll',clear],[reduce,'change',reset]]
    listeners.forEach(([target,name,handler])=>target.addEventListener(name,handler,{passive:true}))
    return ()=>{
      reset()
      listeners.forEach(([target,name,handler])=>target.removeEventListener(name,handler))
    }
  },[enabled,wall])
}
