// A minimal ControlValueAccessor for <km-editor>, to use it with reactive forms (`formControlName`, `[formControl]`) or
// `ngModel`. k-meleon ships no Angular wrappers: copy this directive into your project.
//
// Unlike a native input, the editor reads its value asynchronously and ignores a value it already has, so the accessor
// only forwards `kmInput` (each change by the user) and `kmFocus`/`kmBlur` (touched), and writes `value`.
import { Directive, ElementRef, HostListener, inject } from '@angular/core';
import { NG_VALUE_ACCESSOR } from '@angular/forms';
import type { ControlValueAccessor } from '@angular/forms';
import type { ValueChangeDetail } from 'k-meleon';

@Directive({
  selector: 'km-editor[formControlName], km-editor[formControl], km-editor[ngModel]',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: KmEditorValueAccessor, multi: true }],
})
export class KmEditorValueAccessor implements ControlValueAccessor {
  private readonly editor = inject<ElementRef<HTMLKmEditorElement>>(ElementRef).nativeElement;
  private onChange: (value: string) => void = () => {};
  private onTouched: () => void = () => {};

  @HostListener('kmInput', ['$event'])
  protected handleInput(event: CustomEvent<ValueChangeDetail>): void {
    this.onChange(event.detail.value);
  }

  @HostListener('kmBlur')
  protected handleBlur(): void {
    this.onTouched();
  }

  writeValue(value: string | null): void {
    this.editor.value = value ?? '';
  }

  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.editor.disabled = disabled;
  }
}
