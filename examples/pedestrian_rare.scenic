# A simple program with a very rare value (distance is rarely d = 0.5).
#
# Under the view (collide / brake / continue), collide has probability 0.001, so
# samples can miss it and editing its probability can be costly.
#
# Stand-in classes so the program runs without a simulator model.
from math import isclose
from scenic.core.distributions import distributionFunction

class Car: pass
class Pedestrian: pass

ego = new Car
d = Options({0.5: 0.002, 1: 0.198, 2: 0.5, 3: 0.3})
c = Options({90 deg: 0.5, 0 deg: 0.5})  # crossing or walking along
ped = new Pedestrian ahead of ego by d,
        facing c relative to ego.heading

@distributionFunction
def outcome(d, c):
    if d <= 0.5 and isclose(c, 90 deg):
        return "collide"
    elif d <= 2 and isclose(c, 90 deg):
        return "brake"
    else:
        return "continue"

# The view for this program.
param view_outcome = outcome(d, c)