# A pedestrian at a random gap ahead of an ego car with a random speed.
#
# This example showcases how continuous views get binned.
#
# Stand-in classes so the program runs without a simulator model.
class Car: pass
class Pedestrian: pass

gap = Range(5, 40)  # m
ego = new Car with speed Range(5, 15)  # m/s
ped = new Pedestrian ahead of ego by gap

# Views. Each is continuous, so the values are sorted into bins.
param view_time_to_reach = gap / ego.speed  # s
param view_gap = gap
param view_speed = ego.speed
