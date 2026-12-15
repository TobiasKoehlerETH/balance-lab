import React from 'react'

interface SliderProps {
  id: string
  label: string
  title: string
  min: number
  max: number
  step?: number
  value: number
  /** What the readout shows, e.g. "1.00×" */
  display: string
  valueText: string
  onChange: (value: number) => void
}

/** A labelled range slider with its value shown beside it. */
export default function Slider({ id, label, title, min, max, step = 0.05, value, display, valueText, onChange }: SliderProps) {
  return (
    <div className="speed-control" title={title}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--range-progress': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties}
        aria-valuetext={valueText}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
        // Give the arrow keys back to the game after a mouse drag
        onPointerUp={(event) => event.currentTarget.blur()}
      />
      <output htmlFor={id}>{display}</output>
    </div>
  )
}
