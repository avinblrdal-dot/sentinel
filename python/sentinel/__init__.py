"""Sentinel: contactless fall and breathing sensing with a phone's speaker and microphone.

The phone transmits two inaudible signals at once:

* a repeating FMCW chirp (18-20 kHz) used for *ranging* -- it tells us how far
  away each echo is, so breathing can be measured at the distance where the
  person actually is;
* a continuous tone (21 kHz) used for *Doppler* -- large, fast motions such as
  a fall shift its frequency by hundreds of hertz.

docs/DESIGN.md explains why both are needed. The short version: at the chirp's
frame rate, phase aliases above ~0.1 m/s, which is fine for breathing (about
1 cm/s) and useless for a fall (1-3 m/s).
"""

from .config import Config, Derived, load_config

__all__ = ["Config", "Derived", "load_config"]
