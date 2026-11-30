# The same program as examples/pedestrian.scenic, but with the views defined in the source code.
from math import isclose
from scenic.core.distributions import distributionFunction

class Car: pass
class Pedestrian: pass

ego = new Car
d = Options({1: 0.2, 2: 0.5, 3: 0.3})
c = Options({90 deg: 0.5, 0 deg: 0.5})  # crossing or walking along
ped = new Pedestrian ahead of ego by d,
        facing c relative to ego.heading

# distributionFunction delays the call until the scene is sampled, which is necessary
# to avoid a RandomControlFlowError here since the function branches on the random 
# values d and c.
@distributionFunction
def brake(d, c):
    return "brake" if d <= 2 and isclose(c, 90 deg) else "continue"

# A view is a param named view_<name>. The app sets (or detects) its values.
param view_brake = brake(d, c)
param view_d = d
