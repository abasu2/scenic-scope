# A car drives up a street toward a pedestrian who is about to cross it, past a truck parked at
# the curb that may hide the pedestrian.
#
# The pedestrian's behavior is dynamic: it waits `delay` seconds, then walks west across the car's
# path at `walkSpeed`.
from scenic.core.dynamics.actions import Action
from scenic.core.distributions import distributionFunction

# Stand-in classes so the program runs without a simulator model.
class Car:
    width: 2
    length: 4.5
    height: 1.5

class Truck:
    width: 2.5
    length: 7
    height: 3

class Pedestrian:
    width: 0.5
    length: 0.5
    height: 1.75

class SetWalkingSpeed(Action):
    """Walk straight ahead at a speed in m/s."""
    def __init__(self, speed):
        self.speed = speed
    def applyTo(self, agent, simulation):
        agent.velocity = Vector(0, self.speed).rotatedBy(agent.heading)

behavior Walk(speed):
    while True:
        take SetWalkingSpeed(speed)

behavior CrossAfter(delay, walkSpeed):
    do Walk(0) for delay seconds
    do Walk(walkSpeed)

gap = Range(15, 45)         # m from the car to the pedestrian's crossing line
delay = Range(0, 3)         # s the pedestrian waits before stepping off the curb
walkSpeed = Range(0.8, 1.8) # m/s

ego = new Car with speed Range(5, 15)  # m/s
ped = new Pedestrian at (5, gap), facing 90 deg,
        with behavior CrossAfter(delay, walkSpeed)
truck = new Truck at (3, Range(5, 50))  # parked somewhere along the block

# Views. The tool samples only the initial scene, so these predict what happens next from the
# sampled speeds and delay, assuming the car doesn't brake. Coordinates in metres, from above:
# the car (2 x 4.5) starts at the origin facing north, sweeping x in [-1, 1]; the truck (2.5 x 7)
# at x = 3 covers x in [1.75, 4.25]; the pedestrian (0.5 x 0.5) stands at x = 5.
#   - the car's front reaches the pedestrian at (gap - 2.5) / speed s and its rear clears them
#     at (gap + 2.5) / speed s;
#   - the pedestrian enters the car's path at delay + 3.75 / walk s and leaves it at
#     delay + 6.25 / walk s.
# `hidden` is true when the truck blocks every sight line from the car's centre to the
# pedestrian, which agrees with `ego can see ped` (Scenic forbids `can see` at the top level).
# distributionFunction delays each call until the scene is sampled, so the bodies see concrete
# values and can branch on them.

@distributionFunction
def outcome(gap, speed, delay, walk):
    if (gap + 2.5) / speed <= delay + 3.75 / walk:
        return "car first"
    if delay + 6.25 / walk <= (gap - 2.5) / speed:
        return "ped first"
    return "conflict"

@distributionFunction
def hidden(gap, truck_y):
    return (truck_y - 3.5) / 4.25 <= (gap - 0.25) / 5.25 and (gap + 0.25) / 4.75 <= (truck_y + 3.5) / 1.75

@distributionFunction
def situation(outcome, hidden):
    if outcome != "conflict":
        return "no conflict"
    return "hidden conflict" if hidden else "visible conflict"

order = outcome(gap, ego.speed, delay, walkSpeed)
blocked = hidden(gap, truck.position.y)

param view_situation = situation(order, blocked)
param view_outcome = order
param view_hidden = blocked
param view_speed = ego.speed
